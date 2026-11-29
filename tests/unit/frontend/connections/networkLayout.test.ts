import { describe, expect, it } from "vitest";
import {
  circleLayout,
  findCircles,
} from "../../../../src/views/connections/networkLayout";

/** Every pair of `ids` tied with `weight`. */
const clique = (ids: string[], weight = 1) =>
  ids.flatMap((a, i) =>
    ids.slice(i + 1).map((b) => ({ source: a, target: b, weight })),
  );

const team = ["t1", "t2", "t3", "t4"];
const family = ["f1", "f2", "f3", "f4", "f5"];
// Two tight bunches, one thin tie between them, and a pair with no label.
const edges = [
  ...clique(team, 3),
  ...clique(family, 3),
  { source: "t1", target: "f1", weight: 1 },
  { source: "x1", target: "x2", weight: 1 },
];
const nodes = [
  ...team.map((id) => ({ id, company: "Acme" })),
  ...family.map((id) => ({ id, tags: ["Family"] })),
  { id: "x1" },
  { id: "x2" },
  { id: "y1", company: "Solo Ltd" },
  { id: "y2" },
];

describe("findCircles", () => {
  it("makes a circle of each label and company two share, then everyone else", () => {
    const circles = findCircles(nodes, edges);
    expect(
      circles.map((c) => [c.kind, c.name, [...c.memberIds].sort()]),
    ).toEqual([
      ["circle", "Family", family],
      ["circle", "Acme", team],
      // Ties alone make no circle, and nor does a company of one.
      ["alone", null, ["x1", "x2", "y1", "y2"]],
    ]);
  });

  it("seats someone with several in the smaller one, even with more ties in the bigger", () => {
    // f2 is tied to the whole family, but Book club (f2, x1) is smaller.
    const both = nodes.map((n) =>
      n.id === "f2" || n.id === "x1"
        ? {
            ...n,
            tags: [...((n as { tags?: string[] }).tags ?? []), "Book club"],
          }
        : n,
    );
    const circles = findCircles(both, edges);
    const seat = (id: string) =>
      circles.find((c) => c.memberIds.includes(id))!.name;
    expect(seat("f2")).toBe("Book club");
    expect(seat("x1")).toBe("Book club");
    expect(seat("f1")).toBe("Family");
  });

  it("between two of a size, prefers the one holding more ties, then a label to a company, then by name", () => {
    const loose = [
      { id: "a", tags: ["Climbing"], company: "Big Co" },
      { id: "b", tags: ["Climbing"] },
      { id: "c", company: "Big Co" },
      { id: "d", tags: ["Hiking", "Running"] },
      { id: "e", tags: ["Running"] },
      { id: "f", tags: ["Hiking"] },
      { id: "g", tags: ["Chess", "Go"] },
      { id: "h", tags: ["Chess"] },
      { id: "i", tags: ["Go"] },
    ];
    const circles = findCircles(loose, [
      { source: "g", target: "i", weight: 1 },
    ]);
    const seat = (id: string) =>
      circles.find((c) => c.memberIds.includes(id))!.name;
    // Climbing and Big Co both hold 2 with a: the label.
    expect(seat("a")).toBe("Climbing");
    // Hiking and Running hold 2 each, no ties: by name.
    expect(seat("d")).toBe("Hiking");
    // Chess and Go hold 2 each: g's tie is in Go.
    expect(seat("g")).toBe("Go");
  });

  it("drops a circle its people all left but one, and seats that one again", () => {
    const pair = [
      { id: "a", tags: ["Big", "Small one"] },
      { id: "b", tags: ["Big", "Small two"] },
      { id: "c", tags: ["Big"] },
      { id: "x", tags: ["Small one"] },
      { id: "y", tags: ["Small two"] },
    ];
    // a and b sit in their smaller circles, so Big keeps only c.
    const circles = findCircles(pair, []);
    expect(
      circles.map((c) => [c.kind, c.name, [...c.memberIds].sort()]),
    ).toEqual([
      ["circle", "Small one", ["a", "x"]],
      ["circle", "Small two", ["b", "y"]],
      ["alone", null, ["c"]],
    ]);
  });

  it("puts the most tied member of a circle first", () => {
    const acme = findCircles(nodes, edges).find((c) => c.name === "Acme")!;
    // t1 has the tie to the family too.
    expect(acme.memberIds[0]).toBe("t1");
  });

  it("lands the same way every time", () => {
    expect(findCircles([...nodes].reverse(), edges)).toEqual(
      findCircles(nodes, edges),
    );
  });
});

describe("circleLayout", () => {
  it("gives everyone a place in their own disc, and no two discs overlap", () => {
    const { positions, circles } = circleLayout(findCircles(nodes, edges));
    expect(positions.size).toBe(nodes.length);
    const discs = circles.filter((c) => c.inner === undefined);
    for (const c of discs) {
      for (const id of c.memberIds) {
        const p = positions.get(id)!;
        expect(Math.hypot(p.x - c.center.x, p.y - c.center.y)).toBeLessThan(
          c.radius,
        );
      }
      // Clear of the person in the middle.
      expect(Math.hypot(c.center.x, c.center.y)).toBeGreaterThan(c.radius);
    }
    for (let i = 0; i < discs.length; i++) {
      for (let j = i + 1; j < discs.length; j++) {
        const a = discs[i];
        const b = discs[j];
        expect(
          Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y),
        ).toBeGreaterThanOrEqual(a.radius + b.radius);
      }
    }
  });

  it("rings the people with no tie round all the discs", () => {
    const { positions, circles } = circleLayout(findCircles(nodes, edges));
    const band = circles.find((c) => c.kind === "alone")!;
    const outermost = Math.max(
      ...circles
        .filter((c) => c !== band)
        .map((c) => Math.hypot(c.center.x, c.center.y) + c.radius),
    );
    expect(band.inner).toBeGreaterThanOrEqual(outermost);
    for (const id of band.memberIds) {
      const p = positions.get(id)!;
      const d = Math.hypot(p.x, p.y);
      expect(d).toBeGreaterThan(band.inner!);
      expect(d).toBeLessThan(band.radius);
    }
  });

  it("stretches the picture to a wide page, the band an ellipse round it", () => {
    const wide = circleLayout(findCircles(nodes, edges), 2);
    const band = wide.circles.find((c) => c.kind === "alone")!;
    expect(band.aspect).toBe(2);
    const discs = wide.circles.filter((c) => c !== band);
    for (const c of discs) {
      // Every disc inside the band's inner ellipse.
      const reach = Math.hypot(
        (Math.abs(c.center.x) + c.radius) / 2,
        Math.abs(c.center.y) + c.radius,
      );
      expect(reach).toBeLessThanOrEqual(band.inner!);
    }
    for (const id of band.memberIds) {
      const p = wide.positions.get(id)!;
      const d = Math.hypot(p.x / 2, p.y);
      expect(d).toBeGreaterThan(band.inner!);
      expect(d).toBeLessThan(band.radius);
    }
  });
});
