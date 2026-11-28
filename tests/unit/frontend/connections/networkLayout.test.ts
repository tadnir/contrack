import { describe, expect, it } from "vitest";
import {
  circleLayout,
  circleName,
  findCircles,
  louvain,
} from "../../../../src/views/connections/networkLayout";

/** Every pair of `ids` tied with `weight`. */
const clique = (ids: string[], weight = 1) =>
  ids.flatMap((a, i) =>
    ids.slice(i + 1).map((b) => ({ source: a, target: b, weight })),
  );

const team = ["t1", "t2", "t3", "t4"];
const family = ["f1", "f2", "f3", "f4", "f5"];
// Two tight bunches and one thin tie between them.
const edges = [
  ...clique(team, 3),
  ...clique(family, 3),
  { source: "t1", target: "f1", weight: 1 },
  { source: "x1", target: "x2", weight: 1 },
];
const nodes = [...team, ...family, "x1", "x2", "y1", "y2"].map((id) => ({
  id,
}));
const groups = [
  { id: "g-team", name: "Team chat", memberIds: team },
  { id: "g-office", name: "Whole office", memberIds: [...team, "y1"] },
  { id: "g-family", name: "Family", memberIds: family },
];

describe("louvain", () => {
  it("splits two bunches joined by one thin tie", () => {
    const found = louvain(
      [...team, ...family].sort(),
      edges.filter((e) => !e.source.startsWith("x")),
    );
    expect(found.map((c) => c.join(",")).sort()).toEqual([
      family.join(","),
      team.join(","),
    ]);
  });

  it("leaves everyone alone when nobody is tied", () => {
    expect(louvain(["a", "b"], [])).toEqual([["a"], ["b"]]);
  });
});

describe("findCircles", () => {
  it("makes circles of the bunches, then loose ties, then people with none", () => {
    const circles = findCircles(nodes, edges, groups);
    expect(
      circles.map((c) => [c.kind, c.name, [...c.memberIds].sort()]),
    ).toEqual([
      ["circle", "Family", family],
      ["circle", "Team chat", team],
      ["loose", null, ["x1", "x2"]],
      ["alone", null, ["y1", "y2"]],
    ]);
  });

  it("puts the most tied member of a circle first", () => {
    const team = findCircles(nodes, edges, groups).find(
      (c) => c.name === "Team chat",
    )!;
    // t1 has the tie to the family too.
    expect(team.memberIds[0]).toBe("t1");
  });

  it("lands the same way every time", () => {
    expect(findCircles([...nodes].reverse(), edges, groups)).toEqual(
      findCircles(nodes, edges, groups),
    );
  });
});

describe("circleName", () => {
  it("is the chat holding the most members, the one with fewer outsiders on a tie", () => {
    expect(circleName(team, groups)).toBe("Team chat");
  });

  it("is the label a third of them share, before any chat", () => {
    const tags = new Map([
      ["t1", ["Work"]],
      ["t2", ["Work", "Friends"]],
      ["t3", ["Friends"]],
    ]);
    // Two of four share each: Friends and Work tie, and the name sorts first.
    expect(circleName(team, groups, tags)).toBe("Friends");
    // One label on one person is not enough.
    expect(circleName(team, groups, new Map([["t1", ["Work"]]]))).toBe(
      "Team chat",
    );
  });

  it("is null when no chat holds two of them", () => {
    expect(circleName(["t1", "f1"], groups)).toBeNull();
  });
});

describe("circleLayout", () => {
  it("gives everyone a place in their own disc, and no two discs overlap", () => {
    const { positions, circles } = circleLayout(
      findCircles(nodes, edges, groups),
    );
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
    const { positions, circles } = circleLayout(
      findCircles(nodes, edges, groups),
    );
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
    const wide = circleLayout(findCircles(nodes, edges, groups), 2);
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
