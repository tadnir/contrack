/**
 * The Connections page's layout. People are grouped into circles, the
 * groups of contacts more tied to each other than to anyone else (found with
 * the Louvain method on the ties, weighted by how much each pair shares).
 * Each circle is named after the label (tag) most of it shares, else the
 * group chat most of it shares, drawn as a
 * disc of its members, and the discs sit around the person in the middle,
 * the biggest nearest. It is plain arithmetic, so the same network always
 * lands the same way.
 */

export interface LayoutNode {
  id: string;
  /** Its tags (an address book's labels), which can name its circle. */
  tags?: string[];
}

export interface LayoutEdge {
  source: string;
  target: string;
  weight: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface LayoutGroup {
  id: string;
  name: string | null;
  memberIds: string[];
}

/** The fewest people a circle has: smaller bunches are "Loose ties". */
export const MIN_CIRCLE = 3;

export interface Circle {
  id: string;
  /** The group chat most of it shares, or null when none covers it. */
  name: string | null;
  kind: "circle" | "loose" | "alone";
  /** Its members, the most tied first. */
  memberIds: string[];
}

/**
 * Splits the network into communities with the Louvain method: each person
 * moves to the neighbouring community that raises modularity most, then
 * each community becomes one node, until nothing moves. Visits go in id
 * order, so the result is the same every time.
 */
export function louvain(ids: string[], edges: LayoutEdge[]): string[][] {
  // A weighted graph of indices; self-loops hold the weight inside a node.
  let n = ids.length;
  let adj: Array<Map<number, number>> = ids.map(() => new Map());
  const index = new Map(ids.map((id, i) => [id, i]));
  for (const e of edges) {
    const a = index.get(e.source);
    const b = index.get(e.target);
    if (a === undefined || b === undefined || a === b) continue;
    adj[a].set(b, (adj[a].get(b) ?? 0) + e.weight);
    adj[b].set(a, (adj[b].get(a) ?? 0) + e.weight);
  }
  // Which original people each current node stands for.
  let members: number[][] = ids.map((_, i) => [i]);
  let total = 0;
  for (const row of adj) for (const w of row.values()) total += w;
  if (total === 0) return ids.map((id) => [id]);
  const m2 = total; // twice the total edge weight

  for (let level = 0; level < 20; level++) {
    const degree = adj.map((row) => {
      let d = 0;
      for (const w of row.values()) d += w;
      return d;
    });
    const community = Array.from({ length: n }, (_, i) => i);
    const communityDegree = degree.slice();
    let moved = false;
    for (let pass = 0; pass < 50; pass++) {
      let changed = false;
      for (let i = 0; i < n; i++) {
        const own = community[i];
        // The weight from i to each neighbouring community.
        const toCommunity = new Map<number, number>();
        for (const [j, w] of adj[i]) {
          if (j === i) continue;
          const c = community[j];
          toCommunity.set(c, (toCommunity.get(c) ?? 0) + w);
        }
        communityDegree[own] -= degree[i];
        let best = own;
        let bestGain =
          (toCommunity.get(own) ?? 0) - (communityDegree[own] * degree[i]) / m2;
        for (const [c, w] of [...toCommunity].sort((a, b) => a[0] - b[0])) {
          const gain = w - (communityDegree[c] * degree[i]) / m2;
          if (gain > bestGain + 1e-12) {
            bestGain = gain;
            best = c;
          }
        }
        communityDegree[best] += degree[i];
        if (best !== own) {
          community[i] = best;
          changed = true;
          moved = true;
        }
      }
      if (!changed) break;
    }
    if (!moved) break;
    // Fold each community into one node.
    const renumber = new Map<number, number>();
    for (const c of community) {
      if (!renumber.has(c)) renumber.set(c, renumber.size);
    }
    const next: Array<Map<number, number>> = [...renumber.keys()].map(
      () => new Map(),
    );
    const nextMembers: number[][] = [...renumber.keys()].map(() => []);
    for (let i = 0; i < n; i++) {
      const ci = renumber.get(community[i])!;
      nextMembers[ci].push(...members[i]);
      for (const [j, w] of adj[i]) {
        const cj = renumber.get(community[j])!;
        next[ci].set(cj, (next[ci].get(cj) ?? 0) + w);
      }
    }
    adj = next;
    members = nextMembers;
    n = adj.length;
  }
  return members.map((list) => list.map((i) => ids[i]).sort());
}

/**
 * The circles of a network: its Louvain communities of at least
 * `MIN_CIRCLE` people, each named after the group chat that holds most of
 * it; the rest of the people with ties as "loose", and the people with no
 * tie as "alone".
 */
export function findCircles(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  groups: LayoutGroup[],
): Circle[] {
  const ids = nodes.map((n) => n.id).sort();
  const tagsOf = new Map(nodes.map((n) => [n.id, n.tags ?? []]));
  const present = new Set(ids);
  const kept = edges.filter(
    (e) => present.has(e.source) && present.has(e.target),
  );
  const degree = new Map<string, number>();
  for (const e of kept) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  const byTies = (a: string, b: string) =>
    (degree.get(b) ?? 0) - (degree.get(a) ?? 0) || a.localeCompare(b);

  const tied = ids.filter((id) => degree.has(id));
  const communities = louvain(tied, kept);
  const circles: Circle[] = [];
  const loose: string[] = [];
  for (const community of communities) {
    if (community.length < MIN_CIRCLE) {
      loose.push(...community);
      continue;
    }
    circles.push({
      id: `circle-${community[0]}`,
      name: circleName(community, groups, tagsOf),
      kind: "circle",
      memberIds: [...community].sort(byTies),
    });
  }
  circles.sort(
    (a, b) =>
      b.memberIds.length - a.memberIds.length || a.id.localeCompare(b.id),
  );
  if (loose.length > 0) {
    circles.push({
      id: "loose",
      name: null,
      kind: "loose",
      memberIds: loose.sort(byTies),
    });
  }
  const alone = ids.filter((id) => !degree.has(id));
  if (alone.length > 0) {
    circles.push({ id: "alone", name: null, kind: "alone", memberIds: alone });
  }
  return circles;
}

/**
 * A circle's name. First the tag (an address book's label) that the most of
 * its members have, when at least two and a third of them do: the person
 * named that group of people themselves. Else the group chat that holds the
 * most of them (at least two), the one with fewer outsiders on a tie. Null
 * when neither does.
 */
export function circleName(
  memberIds: string[],
  groups: LayoutGroup[],
  tagsOf: Map<string, string[]> = new Map(),
): string | null {
  const tagCount = new Map<string, number>();
  for (const id of memberIds) {
    for (const tag of tagsOf.get(id) ?? []) {
      tagCount.set(tag, (tagCount.get(tag) ?? 0) + 1);
    }
  }
  const [topTag] = [...tagCount].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  if (topTag && topTag[1] >= Math.max(2, memberIds.length / 3)) {
    return topTag[0];
  }

  const inside = new Set(memberIds);
  let best: { name: string; shared: number; outside: number } | null = null;
  for (const g of groups) {
    if (!g.name) continue;
    let shared = 0;
    for (const id of g.memberIds) if (inside.has(id)) shared++;
    if (shared < 2) continue;
    const outside = g.memberIds.length - shared;
    if (
      !best ||
      shared > best.shared ||
      (shared === best.shared && outside < best.outside)
    ) {
      best = { name: g.name, shared, outside };
    }
  }
  return best?.name ?? null;
}

/** The person's own disc in the middle. */
const ME_RADIUS = 70;
/** The room between two discs. */
const DISC_GAP = 24;
/** How far apart the members of a disc sit: tied people are bigger dots. */
const SPACING = { circle: 34, loose: 30, alone: 24 } as const;
/** The room round a disc's members for its name and theirs. */
const DISC_PAD = 46;
/** The rings of people with no tie: the room each takes, and the gap. */
const RING_SPACING = 40;
const RING_GAP = 44;

export interface PlacedCircle extends Circle {
  center: Point;
  radius: number;
  /** For the band of people with no tie round the outside: where it starts. */
  inner?: number;
  /** The band's width over its height: it is an ellipse, as the page is. */
  aspect?: number;
}

export interface CircleLayout {
  positions: Map<string, Point>;
  circles: PlacedCircle[];
}

/**
 * Places each circle's members in a disc, the most tied in the middle on a
 * sunflower spiral, and packs the discs round the person at 0,0: each disc
 * goes to the nearest free spot, biggest first, so the large circles are
 * close and the loose ties further out. The people with no tie make a band
 * of rings round all of it.
 *
 * `aspect` is the page's width over its height: the search for a free spot
 * walks ellipses that wide, and the band is one, so a wide page is filled
 * side to side rather than left with a round picture in its middle.
 */
export function circleLayout(circles: Circle[], aspect = 1): CircleLayout {
  const stretch = Math.min(3, Math.max(1, aspect));
  const positions = new Map<string, Point>();
  const placed: PlacedCircle[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  const free = (c: Point, r: number) =>
    Math.hypot(c.x, c.y) >= ME_RADIUS + r + DISC_GAP &&
    placed.every(
      (p) =>
        Math.hypot(c.x - p.center.x, c.y - p.center.y) >=
        p.radius + r + DISC_GAP,
    );

  const rings = circles.filter((c) => c.kind === "alone");
  for (const circle of circles) {
    if (circle.kind === "alone") continue;
    const s = SPACING[circle.kind];
    const count = circle.memberIds.length;
    const radius = s * Math.sqrt(count) + DISC_PAD;
    let center: Point = { x: 0, y: 0 };
    search: for (let d = ME_RADIUS + radius + DISC_GAP; ; d += 12) {
      const steps = Math.max(12, Math.ceil((2 * Math.PI * d * stretch) / 24));
      for (let k = 0; k < steps; k++) {
        const angle = -Math.PI / 2 + (k * 2 * Math.PI) / steps;
        const c = {
          x: Math.cos(angle) * d * stretch,
          y: Math.sin(angle) * d,
        };
        if (free(c, radius)) {
          center = c;
          break search;
        }
      }
    }
    placed.push({ ...circle, center, radius });
    circle.memberIds.forEach((id, i) => {
      const r = s * Math.sqrt(i + 0.5);
      const a = i * golden;
      positions.set(id, {
        x: center.x + Math.cos(a) * r,
        y: center.y + Math.sin(a) * r,
      });
    });
  }
  // The people with no tie go round the outside, ring after ring, so the
  // circles stay together in the middle.
  for (const circle of rings) {
    // The smallest ellipse of this shape that holds every disc.
    let ring = DISC_GAP * 2;
    for (const p of placed) {
      ring = Math.max(
        ring,
        Math.hypot(
          (Math.abs(p.center.x) + p.radius) / stretch,
          Math.abs(p.center.y) + p.radius,
        ),
      );
    }
    ring = Math.max(ring, ME_RADIUS) + RING_GAP;
    const inner = ring;
    let i = 0;
    while (i < circle.memberIds.length) {
      // An ellipse's perimeter, near enough (Ramanujan).
      const a = ring * stretch;
      const b = ring;
      const around =
        Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
      const fits = Math.max(1, Math.floor(around / RING_SPACING));
      const count = Math.min(fits, circle.memberIds.length - i);
      const step = (2 * Math.PI) / count;
      const offset = (Math.round(ring / RING_GAP) % 2) * (step / 2);
      for (let j = 0; j < count; j++) {
        const angle = -Math.PI / 2 + offset + j * step;
        positions.set(circle.memberIds[i + j], {
          x: Math.cos(angle) * a,
          y: Math.sin(angle) * b,
        });
      }
      i += count;
      ring += RING_GAP;
    }
    placed.push({
      ...circle,
      center: { x: 0, y: 0 },
      radius: ring - RING_GAP / 2,
      inner: inner - RING_GAP / 2,
      aspect: stretch,
    });
  }
  return { positions, circles: placed };
}
