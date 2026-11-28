/**
 * The Connections page's layout: the person in the middle and each contact
 * on a ring as far out as it is long since they were in touch. It is plain
 * arithmetic, so the same network always lands the same way.
 */

export interface LayoutNode {
  id: string;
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

/** How recently a contact was in touch, nearest first. */
export const CLOSENESS_BANDS = [
  { label: "This month", days: 31 },
  { label: "This year", days: 366 },
  { label: "Earlier", days: Infinity },
  { label: "Not yet", days: NaN },
] as const;

export interface EgoNode extends LayoutNode {
  name: string;
  lastContactedAt: string | null;
}

/** The band of `CLOSENESS_BANDS` a contact falls in, by its last contact. */
export function closenessBand(
  lastContactedAt: string | null,
  now = Date.now(),
): number {
  if (!lastContactedAt) return CLOSENESS_BANDS.length - 1;
  const at = Date.parse(lastContactedAt);
  if (!Number.isFinite(at)) return CLOSENESS_BANDS.length - 1;
  const days = (now - at) / 86_400_000;
  return CLOSENESS_BANDS.findIndex((band) => days <= band.days);
}

/** The room each contact takes on its ring. */
const SPACING = 64;
/** The first ring's radius, and the gap between rings. */
const FIRST_RING = 150;
const RING_GAP = 72;

export interface EgoLayout {
  positions: Map<string, Point>;
  /** Where each band of `CLOSENESS_BANDS` starts and ends, for its circle. */
  bands: Array<{ band: number; inner: number; outer: number }>;
}

/**
 * Places the network around the person, who is at 0,0: each contact on a
 * ring as far out as it is long since they were in touch, so everyone has
 * a place and a line home. Within a band, contacts tied to each other sit
 * side by side (the biggest group of ties first), so their lines stay short.
 */
export function egoLayout(
  nodes: EgoNode[],
  edges: LayoutEdge[],
  now = Date.now(),
): EgoLayout {
  const ids = new Set(nodes.map((node) => node.id));
  // Groups of contacts tied to each other (union-find).
  const parent = new Map(nodes.map((node) => [node.id, node.id]));
  const root = (id: string): string => {
    let r = id;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(id, r);
    return r;
  };
  for (const e of edges) {
    if (!ids.has(e.source) || !ids.has(e.target)) continue;
    parent.set(root(e.source), root(e.target));
  }
  const size = new Map<string, number>();
  for (const node of nodes) {
    const r = root(node.id);
    size.set(r, (size.get(r) ?? 0) + 1);
  }

  const byBand = new Map<number, EgoNode[]>();
  for (const node of nodes) {
    const band = closenessBand(node.lastContactedAt, now);
    byBand.set(band, [...(byBand.get(band) ?? []), node]);
  }

  const positions = new Map<string, Point>();
  const bands: EgoLayout["bands"] = [];
  let ring = FIRST_RING;
  for (let band = 0; band < CLOSENESS_BANDS.length; band++) {
    const members = byBand.get(band);
    if (!members?.length) continue;
    members.sort((a, b) => {
      const ra = root(a.id);
      const rb = root(b.id);
      return (
        (size.get(rb) ?? 0) - (size.get(ra) ?? 0) ||
        ra.localeCompare(rb) ||
        a.name.localeCompare(b.name)
      );
    });
    const inner = ring;
    let i = 0;
    while (i < members.length) {
      const fits = Math.max(1, Math.floor((2 * Math.PI * ring) / SPACING));
      const count = Math.min(fits, members.length - i);
      // A ring that is not full spreads its contacts round the whole circle.
      const step = (2 * Math.PI) / count;
      const offset = ((ring / RING_GAP) % 2) * (step / 2);
      for (let j = 0; j < count; j++) {
        const angle = -Math.PI / 2 + offset + j * step;
        positions.set(members[i + j].id, {
          x: Math.cos(angle) * ring,
          y: Math.sin(angle) * ring,
        });
      }
      i += count;
      ring += RING_GAP;
    }
    bands.push({
      band,
      inner: inner - RING_GAP / 2,
      outer: ring - RING_GAP / 2,
    });
  }
  return { positions, bands };
}
