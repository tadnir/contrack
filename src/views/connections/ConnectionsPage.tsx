/**
 * Connections: the person's network as a picture across the whole page, as
 * the map is. People are grouped into circles, the bunches of contacts more
 * tied to each other than to anyone else, each a tinted disc named after the
 * label or group chat most of it shares, round the person in the middle.
 * Solid lines are connections the person stated; dashed lines join contacts
 * who share notes, meetings or messages, thicker the more they share; dotted
 * lines join contacts in the same small group chat.
 *
 * A floating panel at the top left filters and finds people; the insights
 * panel on the right lists the circles, the top tags and the people, each a
 * way to light up part of the picture; the zoom buttons sit at the bottom
 * right. A click on a contact lights up its ties and opens its card; a click
 * on the background lets go. A drag moves the picture, from the background
 * or from a contact; the wheel zooms round the pointer, and on a touch
 * screen two fingers pinch to zoom and move it together. Pointing at a
 * contact only names it, so the picture stays still.
 */
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  BarChart3,
  Maximize2,
  Minus,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Segmented } from "../../components/ui/Segmented";
import { Modal } from "../../components/ui/Modal";
import { NO_AUTOCORRECT } from "../../components/ui/SearchField";
import { useNetwork } from "../../api/network";
import { NAMES } from "../../lib/names";
import { cn } from "../../lib/utils";
import { fallbackAvatarUrl } from "../../lib/avatar";
import { usePageTitle } from "../../hooks/usePageTitle";
import { useMediaQuery, WIDE_QUERY } from "../../hooks/useMediaQuery";
import { SIDE_PANEL_WIDTH } from "../../components/layout/SidePanel";
import { circleLayout, findCircles, type PlacedCircle } from "./networkLayout";
import {
  between,
  cameraOn,
  homeCamera,
  pinchCamera,
  scaleOf,
  viewBoxOf,
  zoomAt,
  type Box,
  type Camera,
  type Point,
  type Size,
} from "./networkView";
import { NetworkInsightsPane, type Highlight } from "./NetworkInsightsPane";
import { useAuth } from "../../components/auth/AuthGate";

/** The person's own dot, in the middle. */
const ME_R = 30;
const PAD = 60;
/** How far a pointer may move and still be a click, not a drag. */
const CLICK_SLOP = 4;
/** How long the picture rests before its lines and names fit the zoom. */
const SETTLE_MS = 120;
const FLY_MS = 450;

/**
 * The circles' hues, in turn. Mid tones, so the tints and the rings read on
 * the light theme and the dark one alike.
 */
const HUES = [
  "#4f9cf0",
  "#a07cf0",
  "#3bbf8c",
  "#e8a23f",
  "#e46b9c",
  "#3fbfc8",
  "#d9774f",
  "#8fb04a",
  "#c070d8",
  "#6c8cff",
];
const LOOSE_HUE = "#8a9aa3";

export const ConnectionsPage = () => {
  usePageTitle(NAMES.connections.title);
  const navigate = useNavigate();
  const { user } = useAuth();
  const myName = user?.displayName || user?.username || "You";
  const isWide = useMediaQuery(WIDE_QUERY);
  const [minShared, setMinShared] = useState(1);
  const [who, setWho] = useState<"everyone" | "tied">("everyone");
  const [listId, setListId] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<Highlight>(null);
  // Open beside the picture on a wide page, a sheet to ask for on a phone.
  const [paneOpen, setPaneOpen] = useState(
    () =>
      typeof window === "undefined" ||
      (window.matchMedia?.(WIDE_QUERY).matches ?? true),
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [size, setSize] = useState<Size>({ width: 0, height: 0, right: 0 });
  const [camera, setCamera] = useState<Camera | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // The fingers or the mouse on the picture, by pointer id, in px from the
  // page's top left, and what they are doing: one drags, two pinch.
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<
    | {
        kind: "pan";
        x: number;
        y: number;
        camera: Camera;
        moved: boolean;
        onNode: boolean;
      }
    | { kind: "pinch"; a0: Point; b0: Point; camera: Camera }
    | null
  >(null);
  // A drag or pinch that began on a contact does not then choose it.
  const swallowClick = useRef(false);
  const flight = useRef<number | null>(null);
  const { data, isLoading } = useNetwork(minShared);

  const paneCovers = isWide && paneOpen;
  // The page's size, and the room the open panel covers.
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const measure = () =>
      setSize({
        width: page.clientWidth,
        height: page.clientHeight,
        right: paneCovers ? SIDE_PANEL_WIDTH : 0,
      });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    return () => observer.disconnect();
  }, [paneCovers]);

  const { nodes, edges } = useMemo(() => {
    if (!data) return { nodes: [], edges: [] };
    const shown = listId
      ? data.nodes.filter((n) => n.listIds.includes(listId))
      : data.nodes;
    const ids = new Set(shown.map((n) => n.id));
    const kept = data.edges.filter(
      (e) => ids.has(e.source) && ids.has(e.target),
    );
    if (who === "everyone") return { nodes: shown, edges: kept };
    const linked = new Set(kept.flatMap((e) => [e.source, e.target]));
    return { nodes: shown.filter((n) => linked.has(n.id)), edges: kept };
  }, [data, listId, who]);

  const circles = useMemo(() => findCircles(nodes, edges), [nodes, edges]);
  // The free area's shape, so the picture fills the page side to side.
  const aspect =
    size.height > 0
      ? Math.round(((size.width - size.right) / size.height) * 10) / 10
      : 1;
  const { positions, circles: discs } = useMemo(
    () => circleLayout(circles, aspect),
    [circles, aspect],
  );
  // Each disc's name and hue, and each person's disc.
  const discInfo = useMemo(() => {
    const info = new Map<string, { name: string; color: string }>();
    let hue = 0;
    for (const c of discs) {
      info.set(c.id, {
        name: discName(c, discs),
        color: c.kind === "circle" ? HUES[hue++ % HUES.length] : LOOSE_HUE,
      });
    }
    return info;
  }, [discs]);
  const discOf = useMemo(() => {
    const map = new Map<string, PlacedCircle>();
    for (const c of discs) for (const id of c.memberIds) map.set(id, c);
    return map;
  }, [discs]);

  // The picture's extent, with room for the names.
  const box = useMemo<Box>(() => {
    let minX = -ME_R;
    let minY = -ME_R;
    let maxX = ME_R;
    let maxY = ME_R;
    for (const c of discs) {
      const rx = c.radius * (c.aspect ?? 1);
      minX = Math.min(minX, c.center.x - rx);
      minY = Math.min(minY, c.center.y - c.radius);
      maxX = Math.max(maxX, c.center.x + rx);
      maxY = Math.max(maxY, c.center.y + c.radius);
    }
    return {
      x: minX - PAD,
      y: minY - PAD,
      w: Math.max(maxX - minX, 300) + PAD * 2,
      h: Math.max(maxY - minY, 300) + PAD * 2,
    };
  }, [discs]);

  // A new picture starts whole.
  const home = useMemo(() => homeCamera(box), [box]);
  useEffect(() => setCamera(null), [box]);
  const cam = camera ?? home;

  const degree = useMemo(() => {
    const d = new Map<string, number>();
    for (const e of edges) {
      d.set(e.source, (d.get(e.source) ?? 0) + 1);
      d.set(e.target, (d.get(e.target) ?? 0) + 1);
    }
    return d;
  }, [edges]);

  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of nodes) {
      for (const tag of n.tags ?? [])
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 12);
  }, [nodes]);

  // Who the search finds: by name, company or tag.
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return nodes.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        (n.company ?? "").toLowerCase().includes(q) ||
        (n.tags ?? []).some((t) => t.toLowerCase().includes(q)),
    );
  }, [nodes, query]);

  // What is lit: a chosen contact and its ties, else the search, else the
  // circle or tag pressed in the panel. Null lights everyone.
  const lit = useMemo(() => {
    if (selected) {
      const set = new Set([selected]);
      for (const e of edges) {
        if (e.source === selected) set.add(e.target);
        if (e.target === selected) set.add(e.source);
      }
      return set;
    }
    if (found) return new Set(found.map((n) => n.id));
    if (highlight?.kind === "circle") {
      return new Set(discs.find((c) => c.id === highlight.key)?.memberIds);
    }
    if (highlight?.kind === "tag") {
      return new Set(
        nodes
          .filter((n) => (n.tags ?? []).includes(highlight.key))
          .map((n) => n.id),
      );
    }
    return null;
  }, [selected, edges, found, highlight, discs, nodes]);

  const chosen = selected
    ? (nodes.find((n) => n.id === selected) ?? null)
    : null;
  const chosenTies = useMemo(() => {
    if (!selected) return [];
    const weight = new Map<string, number>();
    for (const e of edges) {
      const other =
        e.source === selected
          ? e.target
          : e.target === selected
            ? e.source
            : null;
      if (other)
        weight.set(
          other,
          (weight.get(other) ?? 0) + (e.kind === "connection" ? 100 : e.weight),
        );
    }
    const byId = new Map(nodes.map((n) => [n.id, n]));
    return [...weight]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => byId.get(id))
      .filter((n): n is NonNullable<typeof n> => Boolean(n));
  }, [selected, edges, nodes]);

  // The camera moves smoothly to a place, or jumps with reduced motion.
  const flyTo = useCallback(
    (to: Camera) => {
      if (flight.current !== null) cancelAnimationFrame(flight.current);
      const from = camera ?? home;
      if (
        typeof window === "undefined" ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      ) {
        setCamera(to);
        return;
      }
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / FLY_MS);
        const eased = 1 - Math.pow(1 - t, 3);
        setCamera(between(from, to, eased));
        flight.current = t < 1 ? requestAnimationFrame(step) : null;
      };
      flight.current = requestAnimationFrame(step);
    },
    [camera, home],
  );
  useEffect(
    () => () => {
      if (flight.current !== null) cancelAnimationFrame(flight.current);
    },
    [],
  );

  const ready = size.width > 0 && size.height > 0;
  const scale = ready ? scaleOf(cam, box, size) : 1;
  const vb = ready ? viewBoxOf(cam, box, size) : box;
  // Lines and names are drawn for the scale the picture settles at, not on
  // every frame of a pinch, a wheel turn or a flight: the people and their
  // ties then redraw once it stops, so moving it stays smooth on a phone.
  const [settled, setSettled] = useState<number | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(scale), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [scale]);
  const drawScale = settled ?? scale;

  const flyToPerson = (id: string) => {
    const p = positions.get(id);
    if (!p || !ready) return;
    flyTo({ cx: p.x, cy: p.y, zoom: Math.max(cam.zoom, 2.2) });
  };
  const choose = (id: string | null) => {
    setSelected(id);
    if (id) flyToPerson(id);
  };
  const onHighlight = (next: Highlight) => {
    setHighlight(next);
    setSelected(null);
    if (next?.kind === "circle" && ready) {
      const disc = discs.find((c) => c.id === next.key);
      if (disc)
        flyTo(
          disc.inner !== undefined
            ? home
            : cameraOn(disc.center, disc.radius, box, size),
        );
    }
  };

  const zoomBy = (factor: number) => {
    if (!ready) return;
    const free = size.width - size.right;
    flyTo(zoomAt(cam, box, size, factor, free / 2, size.height / 2));
  };

  const pointAt = (e: React.PointerEvent<SVGSVGElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const capture = (svg: SVGSVGElement, id: number) => {
    try {
      if (!svg.hasPointerCapture(id)) svg.setPointerCapture(id);
    } catch {
      // The pointer is already gone.
    }
  };
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (flight.current !== null) cancelAnimationFrame(flight.current);
    const at = pointAt(e);
    pointers.current.set(e.pointerId, at);
    if (pointers.current.size === 1) {
      swallowClick.current = false;
      gesture.current = {
        kind: "pan",
        x: at.x,
        y: at.y,
        camera: cam,
        moved: false,
        onNode: (e.target as Element).closest("[data-node]") !== null,
      };
      return;
    }
    if (pointers.current.size === 2) {
      // A second finger turns the drag into a pinch.
      const [a0, b0] = [...pointers.current.values()];
      gesture.current = { kind: "pinch", a0, b0, camera: cam };
      swallowClick.current = true;
      for (const id of pointers.current.keys()) capture(e.currentTarget, id);
    }
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const at = pointAt(e);
    pointers.current.set(e.pointerId, at);
    const now = gesture.current;
    if (!now) return;
    if (now.kind === "pinch") {
      const [a1, b1] = [...pointers.current.values()];
      if (!a1 || !b1) return;
      setCamera(pinchCamera(now.camera, box, size, now.a0, now.b0, a1, b1));
      return;
    }
    if (!now.moved && Math.hypot(at.x - now.x, at.y - now.y) < CLICK_SLOP)
      return;
    if (!now.moved) {
      now.moved = true;
      swallowClick.current = true;
      // Keep the drag once the pointer leaves the contact it began on.
      capture(e.currentTarget, e.pointerId);
    }
    const s = scaleOf(now.camera, box, size);
    setCamera({
      ...now.camera,
      cx: now.camera.cx - (at.x - now.x) / s,
      cy: now.camera.cy - (at.y - now.y) / s,
    });
  };
  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const now = gesture.current;
    if (pointers.current.size === 1) {
      // One finger of a pinch lifted: the other drags on from where it is.
      const [rest] = [...pointers.current.values()];
      gesture.current = {
        kind: "pan",
        x: rest.x,
        y: rest.y,
        camera: cam,
        moved: true,
        onNode: false,
      };
      return;
    }
    if (pointers.current.size > 0) return;
    gesture.current = null;
    // A click on the background, not a drag, lets go of the contact.
    if (now?.kind === "pan" && !now.moved && !now.onNode) setSelected(null);
  };

  // The wheel zooms round the pointer. A native listener, since React's
  // wheel listener is passive and cannot keep the page from scrolling.
  const svgRef = useRef<SVGSVGElement>(null);
  const wheelState = useRef({ cam, box, size });
  wheelState.current = { cam, box, size };
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (flight.current !== null) cancelAnimationFrame(flight.current);
      const { cam, box, size } = wheelState.current;
      const rect = svg.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * 0.0015);
      setCamera(
        zoomAt(
          cam,
          box,
          size,
          factor,
          e.clientX - rect.left,
          e.clientY - rect.top,
        ),
      );
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  });

  // The picture itself. It does not depend on the camera, so a drag only
  // moves the viewBox.
  const named = useMemo(
    () => discs.filter((c) => c.inner === undefined),
    [discs],
  );
  const picture = useMemo(
    () => (
      <>
        {/* Each circle, a tinted disc. */}
        <g aria-hidden="true">
          {discs.map((c) => {
            const info = discInfo.get(c.id)!;
            const dim = lit !== null && !c.memberIds.some((id) => lit.has(id));
            if (c.inner !== undefined) {
              return (
                <ellipse
                  key={c.id}
                  rx={c.inner * (c.aspect ?? 1)}
                  ry={c.inner}
                  fill="none"
                  className="stroke-outline-variant"
                  strokeWidth={1.5 / drawScale}
                  strokeDasharray={`${6 / drawScale} ${8 / drawScale}`}
                  opacity={dim ? 0.3 : 1}
                />
              );
            }
            return (
              <circle
                key={c.id}
                cx={c.center.x}
                cy={c.center.y}
                r={c.radius}
                fill={info.color}
                fillOpacity={c.kind === "circle" ? 0.08 : 0.04}
                stroke={info.color}
                strokeOpacity={0.45}
                strokeWidth={1.5 / drawScale}
                strokeDasharray={
                  c.kind === "circle"
                    ? undefined
                    : `${6 / drawScale} ${8 / drawScale}`
                }
                opacity={dim ? 0.35 : 1}
              />
            );
          })}
        </g>

        {/* Lines from the person in the middle to each circle. */}
        <g aria-hidden="true">
          {named.map((c) => (
            <line
              key={c.id}
              x1={0}
              y1={0}
              x2={c.center.x}
              y2={c.center.y}
              stroke={discInfo.get(c.id)!.color}
              strokeOpacity={lit ? 0.04 : 0.14}
              strokeWidth={2 / drawScale}
            />
          ))}
        </g>

        <g>
          {edges.map((e) => {
            const a = positions.get(e.source);
            const b = positions.get(e.target);
            if (!a || !b) return null;
            const on =
              selected !== null &&
              (e.source === selected || e.target === selected);
            const inside = discOf.get(e.source) === discOf.get(e.target);
            const color =
              e.kind === "connection"
                ? "var(--color-primary)"
                : inside
                  ? discInfo.get(discOf.get(e.source)!.id)!.color
                  : "var(--color-on-surface-variant)";
            // A gentle bow, so lines that cross the picture read apart.
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            const bow = inside ? 0 : 0.12;
            const qx = mx - (b.y - a.y) * bow;
            const qy = my + (b.x - a.x) * bow;
            const base =
              e.kind === "connection"
                ? 2.5
                : e.weight < 1
                  ? // A tie only from big groups: thinner than a full one.
                    0.5 + 0.5 * e.weight
                  : Math.min(5, 1 + Math.log2(e.weight));
            return (
              <path
                key={e.id}
                d={`M${a.x} ${a.y}Q${qx} ${qy} ${b.x} ${b.y}`}
                fill="none"
                stroke={color}
                strokeWidth={(on ? base + 1 : base) / Math.sqrt(drawScale)}
                strokeLinecap="round"
                strokeDasharray={
                  e.kind === "shared"
                    ? "6 5"
                    : e.kind === "group"
                      ? "2 4"
                      : undefined
                }
                // Faint until a contact is chosen, then only its own.
                opacity={on ? 0.9 : selected ? 0.02 : lit ? 0.05 : 0.16}
              >
                <title>{e.label}</title>
              </path>
            );
          })}
        </g>

        <g>
          {nodes.map((n) => {
            const p = positions.get(n.id);
            if (!p) return null;
            const ties = degree.get(n.id) ?? 0;
            const disc = discOf.get(n.id);
            const ring = n.themeColor ?? discInfo.get(disc?.id ?? "")?.color;
            // Someone with no tie yet is a smaller, quieter dot.
            const r = ties === 0 ? 10 : 14 + Math.min(10, ties * 1.2);
            const isLit = lit?.has(n.id) ?? false;
            const dim = lit !== null && !isLit;
            const isChosen = selected === n.id;
            // Named once there is room for it, and a lit one always.
            const showName =
              isChosen || (lit !== null ? isLit : drawScale * r >= 13);
            const font = (ties === 0 ? 11 : 12.5) / drawScale; // the same size on screen
            return (
              <g
                key={n.id}
                data-node
                transform={`translate(${p.x} ${p.y})`}
                opacity={dim ? 0.18 : 1}
                className="cursor-pointer focus:outline-none"
                tabIndex={0}
                role="button"
                aria-pressed={isChosen}
                aria-label={n.name}
                onClick={() => {
                  if (swallowClick.current) return;
                  setSelected((s) => (s === n.id ? null : n.id));
                }}
                onDoubleClick={() => navigate(`/contact/${n.id}`)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelected((s) => (s === n.id ? null : n.id));
                  }
                }}
              >
                {isChosen && <circle r={r * 2.4} fill="url(#network-glow)" />}
                <circle
                  r={r + (isChosen ? 4 : 2.5)}
                  fill={ring ?? "var(--color-primary)"}
                />
                <image
                  href={n.avatarUrl || fallbackAvatarUrl(n.name)}
                  x={-r}
                  y={-r}
                  width={r * 2}
                  height={r * 2}
                  clipPath="url(#network-avatar)"
                  preserveAspectRatio="xMidYMid slice"
                />
                {showName && (
                  <text
                    y={r + 4 / drawScale + font}
                    textAnchor="middle"
                    className={cn(
                      ties === 0
                        ? "fill-on-surface-variant font-medium"
                        : "fill-on-surface font-semibold",
                    )}
                    style={{ fontSize: font }}
                    paintOrder="stroke"
                    stroke="var(--color-surface-container-lowest)"
                    strokeWidth={font / 3}
                    strokeLinejoin="round"
                  >
                    {n.name}
                  </text>
                )}
                <title>{n.company ? `${n.name}, ${n.company}` : n.name}</title>
              </g>
            );
          })}
        </g>

        {/* Each circle's name, a pill at its top, over the people. */}
        <g aria-hidden="true">
          {discs.map((c) => {
            const info = discInfo.get(c.id)!;
            const font = 14 / Math.max(drawScale, 0.35);
            const width = (info.name.length * 0.62 + 2.2) * font;
            // The band's name sits at its foot, clear of the panel at the top.
            const y = c.inner !== undefined ? c.inner : c.center.y - c.radius;
            const x = c.inner !== undefined ? 0 : c.center.x;
            const dim = lit !== null && !c.memberIds.some((id) => lit.has(id));
            return (
              <g
                key={c.id}
                transform={`translate(${x} ${y})`}
                opacity={dim ? 0.35 : 1}
              >
                <rect
                  x={-width / 2}
                  y={-font * 0.95}
                  width={width}
                  height={font * 1.9}
                  rx={font * 0.95}
                  className="fill-surface-container-high"
                  stroke={info.color}
                  strokeOpacity={0.6}
                  strokeWidth={1.2 / drawScale}
                />
                <circle
                  cx={-width / 2 + font * 0.85}
                  r={font * 0.28}
                  fill={info.color}
                />
                <text
                  x={font * 0.4}
                  y={font * 0.35}
                  textAnchor="middle"
                  className="fill-on-surface font-semibold"
                  style={{ fontSize: font }}
                >
                  {info.name}
                </text>
              </g>
            );
          })}
        </g>

        <g aria-label={myName}>
          <circle r={ME_R * 2.2} fill="url(#network-glow)" />
          <circle
            r={ME_R + 4}
            className="fill-surface-container-lowest stroke-primary"
            strokeWidth={2}
          />
          <circle r={ME_R} fill="url(#network-me)" />
          <text
            y={7}
            textAnchor="middle"
            className="fill-on-primary font-bold"
            style={{ fontSize: 20 }}
          >
            {myName.trim().charAt(0).toUpperCase()}
          </text>
          <text
            y={ME_R + 22}
            textAnchor="middle"
            className="fill-on-surface font-bold"
            style={{ fontSize: 13 / Math.max(drawScale, 0.5) }}
            paintOrder="stroke"
            stroke="var(--color-surface-container-lowest)"
            strokeWidth={4}
          >
            You
          </text>
        </g>
      </>
    ),
    [
      discs,
      discInfo,
      discOf,
      named,
      edges,
      nodes,
      positions,
      degree,
      lit,
      selected,
      drawScale,
      myName,
      navigate,
    ],
  );

  // "/" finds, Escape lets go, I opens the insights.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.closest("input, textarea, select, [contenteditable=true]") !==
          null && target !== null;
      if (event.key === "Escape" && !typing) {
        if (document.querySelector('[role="dialog"]')) return;
        setSelected(null);
        setHighlight(null);
        return;
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "/") {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.key === "i" || event.key === "I") {
        setPaneOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const lists = data?.lists ?? [];
  const empty = !isLoading && nodes.length === 0;

  const filters = (
    <div className="flex flex-wrap items-center gap-2">
      <Segmented
        label="Who to show"
        value={who}
        onChange={setWho}
        options={[
          { value: "everyone", label: "Everyone" },
          { value: "tied", label: "With ties" },
        ]}
      />
      <Segmented
        label="Shared notes before a tie"
        value={minShared}
        onChange={setMinShared}
        options={[
          { value: 1, label: "1+" },
          { value: 2, label: "2+" },
          { value: 3, label: "3+" },
          { value: 5, label: "5+" },
        ]}
      />
      {lists.length > 0 && (
        <select
          aria-label="Only this list"
          value={listId}
          onChange={(e) => setListId(e.target.value)}
          className="h-9 rounded-xl bg-surface-container-high/60 border border-outline-variant/30 px-2 text-sm text-on-surface"
        >
          <option value="">All lists</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );

  const search = (
    <div className="focus-frame relative flex-1 flex items-center bg-surface-container-high/60 focus-within:bg-surface-container-high rounded-xl border border-outline-variant/30">
      <Search
        className="absolute left-3 w-4 h-4 text-on-surface-variant pointer-events-none"
        aria-hidden="true"
      />
      <input
        ref={searchRef}
        type="search"
        {...NO_AUTOCORRECT}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setSelected(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && found && found.length > 0) {
            e.preventDefault();
            choose(found[0].id);
          } else if (e.key === "Escape") {
            setQuery("");
            e.currentTarget.blur();
          }
        }}
        placeholder="Find a person, company or tag… (/)"
        aria-label="Find in the picture"
        className="w-full min-h-[40px] bg-transparent text-sm text-on-surface placeholder:text-on-surface-variant/70 py-2 pl-9 pr-16"
      />
      {found && (
        <span className="absolute right-3 text-xs font-semibold tabular-nums text-on-surface-variant">
          {found.length === 1 ? "1 match" : `${found.length} matches`}
        </span>
      )}
    </div>
  );

  return (
    <div className="flex w-full h-full relative bg-surface-container-lowest overflow-hidden">
      <div ref={pageRef} className="relative flex-1 min-w-0 h-full">
        <h1 className="sr-only">{NAMES.connections.label}</h1>

        {ready && !empty && (
          <svg
            ref={svgRef}
            viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
            role="img"
            aria-label={`${nodes.length} contacts and ${edges.length} ties`}
            className="absolute inset-0 w-full h-full touch-none select-none cursor-grab active:cursor-grabbing"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            <defs>
              <clipPath id="network-avatar" clipPathUnits="objectBoundingBox">
                <circle cx="0.5" cy="0.5" r="0.5" />
              </clipPath>
              <pattern
                id="network-dots"
                width="28"
                height="28"
                patternUnits="userSpaceOnUse"
              >
                <circle
                  cx="14"
                  cy="14"
                  r="1.2"
                  className="fill-outline-variant"
                />
              </pattern>
              <radialGradient id="network-me" cx="35%" cy="30%" r="75%">
                <stop offset="0%" stopColor="var(--color-primary-container)" />
                <stop offset="100%" stopColor="var(--color-primary)" />
              </radialGradient>
              <radialGradient id="network-glow">
                <stop
                  offset="0%"
                  stopColor="var(--color-primary)"
                  stopOpacity="0.35"
                />
                <stop
                  offset="100%"
                  stopColor="var(--color-primary)"
                  stopOpacity="0"
                />
              </radialGradient>
            </defs>
            <rect
              x={vb.x}
              y={vb.y}
              width={vb.w}
              height={vb.h}
              fill="url(#network-dots)"
              opacity={0.6}
              aria-hidden="true"
            />

            {picture}
          </svg>
        )}

        {empty && (
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <p className="glass-panel shadow-xl rounded-2xl border border-outline-variant/20 px-4 py-3 text-sm text-on-surface-variant max-w-sm text-center">
              {who === "tied"
                ? "No ties yet. Add a connection on a contact's page, or log a note or meeting with two people, and they show up here"
                : "No contacts yet"}
            </p>
          </div>
        )}

        {/* The top left: find and filter, and the chosen contact's card. */}
        <div className="absolute top-4 left-4 z-10 flex flex-col gap-2 w-[calc(100%-2rem)] max-w-[520px] lg:max-w-[min(520px,calc(100%-24rem))] pointer-events-none">
          <div className="pointer-events-auto flex flex-col gap-2 p-2 rounded-2xl glass-panel shadow-xl border border-outline-variant/20">
            <div className="flex items-center gap-1.5">
              {search}
              <button
                type="button"
                onClick={() => flyTo(home)}
                aria-label="Fit the picture"
                title="Fit the picture"
                className="btn-secondary btn-icon shrink-0"
              >
                <Maximize2 className="w-4 h-4" aria-hidden="true" />
              </button>
              {!isWide && (
                <>
                  <button
                    type="button"
                    onClick={() => setFiltersOpen(true)}
                    aria-label="Filters"
                    className="btn-secondary btn-icon shrink-0"
                  >
                    <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaneOpen(true)}
                    aria-label="Insights"
                    className="btn-secondary btn-icon shrink-0"
                  >
                    <BarChart3 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
            {isWide && filters}
          </div>

          {chosen && (
            <section
              aria-label="Chosen contact"
              className="pointer-events-auto glass-panel shadow-xl rounded-2xl border border-outline-variant/20 p-3 flex flex-col gap-3 max-w-sm"
            >
              <div className="flex items-center gap-3">
                <img
                  src={chosen.avatarUrl || fallbackAvatarUrl(chosen.name)}
                  alt=""
                  className="w-12 h-12 rounded-full object-cover ring-2 shrink-0"
                  style={{
                    ["--tw-ring-color" as string]:
                      chosen.themeColor ??
                      discInfo.get(discOf.get(chosen.id)?.id ?? "")?.color,
                  }}
                />
                <div className="flex-1 min-w-0">
                  <p className="text-base font-bold text-on-surface truncate">
                    {chosen.name}
                  </p>
                  {chosen.company && (
                    <p className="text-xs text-on-surface-variant truncate">
                      {chosen.company}
                    </p>
                  )}
                  <p className="text-xs text-on-surface-variant flex items-center gap-1.5 mt-0.5">
                    <span
                      aria-hidden="true"
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{
                        background: discInfo.get(
                          discOf.get(chosen.id)?.id ?? "",
                        )?.color,
                      }}
                    />
                    <span className="truncate">
                      {discInfo.get(discOf.get(chosen.id)?.id ?? "")?.name}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0">
                      {chosenTies.length === 1
                        ? "1 tie"
                        : `${chosenTies.length} ties`}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label="Let go"
                  title="Let go (Escape)"
                  className="hit-area state-layer p-1 rounded-lg text-on-surface-variant hover:text-on-surface self-start"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              {chosenTies.length > 0 && (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant mb-1.5">
                    Closest ties
                  </p>
                  <ul className="flex flex-wrap gap-1.5">
                    {chosenTies.slice(0, 8).map((n) => (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => choose(n.id)}
                          title={n.name}
                          className="state-layer flex items-center gap-1.5 rounded-full bg-surface-container-high/70 border border-outline-variant/30 pl-0.5 pr-2 py-0.5 text-xs text-on-surface max-w-[10rem]"
                        >
                          <img
                            src={n.avatarUrl || fallbackAvatarUrl(n.name)}
                            alt=""
                            className="w-5 h-5 rounded-full object-cover shrink-0"
                          />
                          <span className="truncate">{n.name}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <button
                type="button"
                className="btn-primary btn-sm self-start"
                onClick={() => navigate(`/contact/${chosen.id}`)}
              >
                Open contact
              </button>
            </section>
          )}
        </div>

        {/* The bottom left: the count and the key to the lines. */}
        {!empty && (
          <div className="absolute left-4 bottom-[calc(env(safe-area-inset-bottom)+5rem)] md:bottom-4 z-[3] flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 rounded-xl glass-panel shadow-lg border border-outline-variant/20 text-xs text-on-surface-variant max-w-[calc(100%-6rem)]">
            <span className="font-semibold text-on-surface tabular-nums">
              {nodes.length.toLocaleString()} people ·{" "}
              {edges.length.toLocaleString()} ties
            </span>
            <LegendLine label="Connection" color="var(--color-primary)" />
            <LegendLine
              label="Shared notes"
              color="var(--color-on-surface-variant)"
              dash="6 5"
            />
            <LegendLine
              label="Same group chat"
              color="var(--color-on-surface-variant)"
              dash="2 4"
            />
          </div>
        )}

        {/* The bottom right: zoom, clear of the open panel. */}
        <div
          className={cn(
            "absolute right-4 bottom-[calc(env(safe-area-inset-bottom)+5rem)] md:bottom-4 z-[3] flex flex-col rounded-xl glass-panel shadow-lg border border-outline-variant/20 overflow-hidden transition-[right]",
            paneCovers && "lg:right-[21rem]",
          )}
        >
          <ZoomButton label="Zoom in" onClick={() => zoomBy(1.4)}>
            <Plus className="w-4 h-4" aria-hidden="true" />
          </ZoomButton>
          <span className="h-px bg-outline-variant/40" aria-hidden="true" />
          <ZoomButton label="Zoom out" onClick={() => zoomBy(1 / 1.4)}>
            <Minus className="w-4 h-4" aria-hidden="true" />
          </ZoomButton>
        </div>
      </div>

      <NetworkInsightsPane
        isOpen={paneOpen}
        onToggle={setPaneOpen}
        stats={{
          people: nodes.length,
          ties: edges.length,
          circles: discs.filter((c) => c.kind === "circle").length,
        }}
        circles={discs
          .filter((c) => c.kind !== "alone")
          .map((c) => ({
            id: c.id,
            name: discInfo.get(c.id)!.name,
            color: discInfo.get(c.id)!.color,
            count: c.memberIds.length,
          }))}
        tags={tagCounts}
        people={[...(lit ? nodes.filter((n) => lit.has(n.id)) : nodes)]
          .sort(
            (a, b) =>
              (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) ||
              a.name.localeCompare(b.name),
          )
          .map((n) => {
            const info = discInfo.get(discOf.get(n.id)?.id ?? "");
            return {
              id: n.id,
              name: n.name,
              avatarUrl: n.avatarUrl,
              circle: info?.name ?? "",
              color: info?.color ?? LOOSE_HUE,
              ties: degree.get(n.id) ?? 0,
            };
          })}
        highlight={highlight}
        onHighlight={onHighlight}
        onSelectPerson={(id) => {
          if (!isWide) setPaneOpen(false);
          choose(id);
        }}
      />

      {!isWide && (
        <Modal
          isOpen={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          title="Filters"
          size="md"
        >
          <div className="p-4">{filters}</div>
        </Modal>
      )}
    </div>
  );
};

const ZoomButton = ({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    onClick={onClick}
    className="hit-area state-layer w-9 h-9 flex items-center justify-center text-on-surface cursor-pointer"
  >
    {children}
  </button>
);

const LegendLine = ({
  label,
  color,
  dash,
}: {
  label: string;
  color: string;
  dash?: string;
}) => (
  <span className="flex items-center gap-1.5">
    <svg width="22" height="6" aria-hidden="true">
      <line
        x1="1"
        y1="3"
        x2="21"
        y2="3"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeDasharray={dash}
      />
    </svg>
    {label}
  </span>
);

/** A circle's name: its label or company, else a plain one by its kind. */
function discName(
  circle: { id: string; name: string | null; kind: string },
  all: Array<{ id: string; kind: string; name: string | null }>,
): string {
  if (circle.kind === "alone") return "No label yet";
  if (circle.name) return circle.name;
  const unnamed = all.filter((c) => c.kind === "circle" && !c.name);
  return `Circle ${unnamed.findIndex((c) => c.id === circle.id) + 1}`;
}
