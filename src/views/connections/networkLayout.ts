/**
 * The Connections page's layout. People are grouped into circles by what the
 * address book says about them: each label (tag) and each company that two
 * or more people share is a circle with that name. Someone with several sits
 * in the smallest, the most specific. The ties (shared chats, messages)
 * only draw the lines and order each circle, the most tied in the middle;
 * they never make a circle. Each circle is a disc of its members, the discs
 * sit around the person in the middle, the biggest nearest, and the people
 * with no label or shared company ring all of it. It is plain arithmetic, so
 * the same network always lands the same way.
 */

export interface LayoutNode {
  id: string;
  /** Its tags (an address book's labels), each a circle it can sit in. */
  tags?: string[];
  /** Its company, a circle it can sit in too. */
  company?: string | null;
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

/** The fewest people who share a label or company for it to be a circle. */
const MIN_CIRCLE = 2;

export interface Circle {
  id: string;
  /** The label or company, or null for the people with neither. */
  name: string | null;
  kind: "circle" | "alone";
  /** Its members, the most tied first. */
  memberIds: string[];
}

interface Candidate {
  key: string;
  name: string;
  /** A label the owner chose beats a company on a tie. */
  rank: 0 | 1;
  members: Set<string>;
}

/**
 * The circles of a network: one for each label and each company that at
 * least `MIN_CIRCLE` people share, biggest first, then the people with
 * neither as "alone", the most tied first. A person with several sits in the
 * smallest (the most specific); between two of a size, the one holding the
 * most of their ties, then a label before a company, then by name.
 */
export function findCircles(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
): Circle[] {
  const ids = nodes.map((n) => n.id).sort();
  const present = new Set(ids);
  const neighbours = new Map<string, Set<string>>();
  for (const e of edges) {
    if (!present.has(e.source) || !present.has(e.target)) continue;
    if (e.source === e.target) continue;
    for (const [a, b] of [
      [e.source, e.target],
      [e.target, e.source],
    ]) {
      const set = neighbours.get(a) ?? new Set<string>();
      set.add(b);
      neighbours.set(a, set);
    }
  }
  const ties = (id: string) => neighbours.get(id)?.size ?? 0;
  const byTies = (a: string, b: string) =>
    ties(b) - ties(a) || a.localeCompare(b);

  const candidates = new Map<string, Candidate>();
  const add = (id: string, key: string, name: string, rank: 0 | 1) => {
    const c = candidates.get(key) ?? { key, name, rank, members: new Set() };
    c.members.add(id);
    candidates.set(key, c);
  };
  for (const n of nodes) {
    for (const tag of new Set(n.tags ?? [])) add(n.id, `tag:${tag}`, tag, 0);
    const company = n.company?.trim();
    if (company) add(n.id, `company:${company}`, company, 1);
  }
  const shared = [...candidates.values()].filter(
    (c) => c.members.size >= MIN_CIRCLE,
  );
  const of = new Map<string, Candidate[]>();
  for (const c of shared) {
    for (const id of c.members) of.set(id, [...(of.get(id) ?? []), c]);
  }

  // Seat everyone, then drop a circle left with fewer than MIN_CIRCLE (its
  // people sat elsewhere) and seat again, until every circle holds.
  const open = new Set(shared.map((c) => c.key));
  let seats = new Map<string, string[]>();
  let alone: string[] = [];
  for (;;) {
    seats = new Map();
    alone = [];
    for (const id of ids) {
      const options = (of.get(id) ?? []).filter((c) => open.has(c.key));
      if (options.length === 0) {
        alone.push(id);
        continue;
      }
      const near = neighbours.get(id) ?? new Set<string>();
      const tiesIn = (c: Candidate) => {
        let count = 0;
        for (const other of near) if (c.members.has(other)) count++;
        return count;
      };
      const [best] = [...options].sort(
        (a, b) =>
          a.members.size - b.members.size ||
          tiesIn(b) - tiesIn(a) ||
          a.rank - b.rank ||
          a.key.localeCompare(b.key),
      );
      seats.set(best.key, [...(seats.get(best.key) ?? []), id]);
    }
    const thin = [...open].filter(
      (key) => (seats.get(key)?.length ?? 0) < MIN_CIRCLE,
    );
    if (thin.length === 0) break;
    for (const key of thin) open.delete(key);
  }

  const circles: Circle[] = [...seats].map(([key, memberIds]) => ({
    id: `circle-${key}`,
    name: candidates.get(key)!.name,
    kind: "circle" as const,
    memberIds: memberIds.sort(byTies),
  }));
  circles.sort(
    (a, b) =>
      b.memberIds.length - a.memberIds.length || a.id.localeCompare(b.id),
  );
  if (alone.length > 0) {
    circles.push({
      id: "alone",
      name: null,
      kind: "alone",
      memberIds: alone.sort(byTies),
    });
  }
  return circles;
}

/** The person's own disc in the middle. */
const ME_RADIUS = 70;
/** The room between two discs. */
const DISC_GAP = 24;
/** How far apart the members of a disc sit. */
const SPACING = { circle: 34, alone: 24 } as const;
/** The room round a disc's members for its name and theirs. */
const DISC_PAD = 46;
/** The rings of people in no circle: the room each takes, and the gap. */
const RING_SPACING = 40;
const RING_GAP = 44;

export interface PlacedCircle extends Circle {
  center: Point;
  radius: number;
  /** For the band of people in no circle round the outside: where it starts. */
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
 * close and the small ones further out. The people with no label or shared
 * company make a band of rings round all of it, the most tied innermost.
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
  // The people in no circle go round the outside, ring after ring, so the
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
