import { describe, expect, it } from "vitest";
import {
  closenessBand,
  egoLayout,
} from "../../../../src/views/connections/networkLayout";

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

describe("egoLayout", () => {
  const now = Date.parse("2026-11-28T12:00:00Z");
  const node = (id: string, lastContactedAt: string | null) => ({
    id,
    name: id,
    lastContactedAt,
  });

  it("places everyone, nearer the middle the more recently in touch", () => {
    const nodes = [
      node("recent", "2026-11-20T00:00:00Z"),
      node("year", "2026-03-01T00:00:00Z"),
      node("old", "2020-01-01T00:00:00Z"),
      node("never", null),
    ];
    const { positions, bands } = egoLayout(nodes, [], now);
    expect(positions.size).toBe(4);
    const r = (id: string) =>
      Math.hypot(positions.get(id)!.x, positions.get(id)!.y);
    expect(r("recent")).toBeLessThan(r("year"));
    expect(r("year")).toBeLessThan(r("old"));
    expect(r("old")).toBeLessThan(r("never"));
    expect(bands.map((b) => b.band)).toEqual([0, 1, 2, 3]);
  });

  it("seats tied contacts side by side, and nobody on top of anyone", () => {
    const nodes = Array.from({ length: 120 }, (_, i) => node(`n${i}`, null));
    const edges = [
      { source: "n5", target: "n90", weight: 1 },
      { source: "n90", target: "n40", weight: 1 },
    ];
    const { positions } = egoLayout(nodes, edges, now);
    expect(positions.size).toBe(120);
    const points = [...positions.values()];
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        expect(dist(points[i], points[j])).toBeGreaterThan(20);
      }
    }
    expect(dist(positions.get("n5")!, positions.get("n90")!)).toBeLessThan(150);
    expect(dist(positions.get("n90")!, positions.get("n40")!)).toBeLessThan(
      150,
    );
  });

  it("puts a contact never in touch, or with a bad date, in the last band", () => {
    expect(closenessBand(null, now)).toBe(3);
    expect(closenessBand("not a date", now)).toBe(3);
    expect(closenessBand("2026-11-28T00:00:00Z", now)).toBe(0);
  });
});
