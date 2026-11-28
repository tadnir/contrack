/**
 * Connections: the person's network as a picture, a page of its own. People
 * are grouped into circles, the bunches of contacts more tied to each other
 * than to anyone else, each a disc named after the group chat most of it
 * shares, around the person in the middle. Solid lines are connections the
 * person stated; dashed lines join contacts who share notes, meetings or
 * messages, thicker the more they share; dotted lines join contacts in the
 * same small group chat. A click on a contact lights up its ties and names
 * it in a card that opens it; a click on the background lets go, and a drag
 * there moves the picture. Pointing at a contact only names it, so the
 * picture stays still.
 */
import React, { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { PageHeader } from "../../components/layout/PageHeader";
import { Segmented } from "../../components/ui/Segmented";
import { useNetwork } from "../../api/network";
import { PAGE_TOP, PAGE_X } from "../../lib/styles";
import { NAMES } from "../../lib/names";
import { cn } from "../../lib/utils";
import { fallbackAvatarUrl } from "../../lib/avatar";
import { usePageTitle } from "../../hooks/usePageTitle";
import { circleLayout, findCircles } from "./networkLayout";
import { useAuth } from "../../components/auth/AuthGate";

const SIZE = 1000;
/** The person's own dot, in the middle. */
const ME_R = 26;
const PAD = 40;
/** How far a pointer may move and still be a click, not a drag. */
const CLICK_SLOP = 4;

interface View {
  x: number;
  y: number;
  zoom: number;
}

const HOME: View = { x: 0, y: 0, zoom: 1 };

export const ConnectionsPage = () => {
  usePageTitle(NAMES.connections.title);
  const navigate = useNavigate();
  const { user } = useAuth();
  const myName = user?.displayName || user?.username || "You";
  const [minShared, setMinShared] = useState(1);
  const [who, setWho] = useState<"everyone" | "tied">("everyone");
  const [listId, setListId] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>(HOME);
  const drag = useRef<{
    x: number;
    y: number;
    view: View;
    moved: boolean;
  } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const { data, isLoading } = useNetwork(minShared);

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

  const circles = useMemo(
    () => findCircles(nodes, edges, data?.groups ?? []),
    [nodes, edges, data],
  );
  const { positions, circles: discs } = useMemo(
    () => circleLayout(circles),
    [circles],
  );
  const circleOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of discs) {
      for (const id of c.memberIds) map.set(id, discName(c, discs));
    }
    return map;
  }, [discs]);

  // Fit the picture: the layout's extent, with room for the names.
  const box = useMemo(() => {
    // The person's own dot is always on the picture.
    let minX = -ME_R;
    let minY = -ME_R;
    let maxX = ME_R;
    let maxY = ME_R;
    for (const c of discs) {
      minX = Math.min(minX, c.center.x - c.radius);
      minY = Math.min(minY, c.center.y - c.radius);
      maxX = Math.max(maxX, c.center.x + c.radius);
      maxY = Math.max(maxY, c.center.y + c.radius);
    }
    if (positions.size === 0)
      return { x: -SIZE / 2, y: -SIZE / 2, w: SIZE, h: SIZE };
    return {
      x: minX - PAD,
      y: minY - PAD,
      w: Math.max(maxX - minX, 200) + PAD * 2,
      h: Math.max(maxY - minY, 200) + PAD * 2,
    };
  }, [discs, positions]);

  const degree = useMemo(() => {
    const d = new Map<string, number>();
    for (const e of edges) {
      d.set(e.source, (d.get(e.source) ?? 0) + 1);
      d.set(e.target, (d.get(e.target) ?? 0) + 1);
    }
    return d;
  }, [edges]);

  const neighbors = useMemo(() => {
    if (!selected) return null;
    const set = new Set([selected]);
    for (const e of edges) {
      if (e.source === selected) set.add(e.target);
      if (e.target === selected) set.add(e.source);
    }
    return set;
  }, [selected, edges]);
  const chosen = selected
    ? (nodes.find((n) => n.id === selected) ?? null)
    : null;

  const w = box.w / view.zoom;
  const h = box.h / view.zoom;
  const viewBox = `${box.x + (box.w - w) / 2 + view.x} ${box.y + (box.h - h) / 2 + view.y} ${w} ${h}`;
  const zoomBy = (factor: number) =>
    setView((v) => ({
      ...v,
      zoom: Math.min(6, Math.max(0.5, v.zoom * factor)),
    }));

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest("[data-node]")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, view, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const start = drag.current;
    const svg = svgRef.current;
    if (!start || !svg) return;
    if (
      !start.moved &&
      Math.hypot(e.clientX - start.x, e.clientY - start.y) < CLICK_SLOP
    )
      return;
    start.moved = true;
    const scale = w / svg.clientWidth;
    setView({
      ...start.view,
      x: start.view.x - (e.clientX - start.x) * scale,
      y: start.view.y - (e.clientY - start.y) * scale,
    });
  };
  const onPointerUp = () => {
    // A click on the background, not a drag, lets go of the contact.
    if (drag.current && !drag.current.moved) setSelected(null);
    drag.current = null;
  };

  const lists = data?.lists ?? [];
  const empty = !isLoading && nodes.length === 0;

  return (
    <div className="w-full h-full overflow-y-auto bg-surface relative">
      <div
        className={cn(
          "max-w-6xl mx-auto flex flex-col gap-4 pb-16 h-full",
          PAGE_X,
          PAGE_TOP,
        )}
      >
        <PageHeader
          title={NAMES.connections.label}
          description={NAMES.connections.description}
        >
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
                className="h-9 rounded-md bg-surface-container-low px-2 text-sm"
              >
                <option value="">Everyone</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </PageHeader>

        {empty ? (
          <p className="text-sm text-on-surface-variant max-w-prose">
            {who === "tied"
              ? "No ties yet. Add a connection on a contact's page, or log a note or meeting with two people, and they show up here"
              : "No contacts yet"}
          </p>
        ) : (
          <div className="relative flex-1 min-h-[420px] rounded-2xl bg-surface-container-low overflow-hidden">
            <svg
              ref={svgRef}
              viewBox={viewBox}
              role="img"
              aria-label={`${nodes.length} contacts and ${edges.length} ties`}
              className="w-full h-full touch-none select-none cursor-grab active:cursor-grabbing"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onWheel={(e) => zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1)}
            >
              <defs>
                <clipPath id="network-avatar" clipPathUnits="objectBoundingBox">
                  <circle cx="0.5" cy="0.5" r="0.5" />
                </clipPath>
              </defs>
              {/* Each circle, a faint disc named at its top. */}
              <g aria-hidden="true">
                {discs.map((c) =>
                  c.inner !== undefined ? (
                    <g key={c.id}>
                      <circle
                        r={c.inner}
                        className="fill-none stroke-outline-variant"
                        strokeWidth={1}
                        strokeDasharray="4 6"
                      />
                      <text
                        y={-c.inner + 22}
                        textAnchor="middle"
                        className="fill-on-surface-variant text-[15px] font-semibold"
                        paintOrder="stroke"
                        stroke="var(--color-surface-container-low, white)"
                        strokeWidth={4}
                      >
                        {discName(c, discs)}
                      </text>
                    </g>
                  ) : (
                    <g key={c.id}>
                      <circle
                        cx={c.center.x}
                        cy={c.center.y}
                        r={c.radius}
                        className={
                          c.kind === "circle"
                            ? "fill-surface-container stroke-outline-variant"
                            : "fill-none stroke-outline-variant"
                        }
                        strokeWidth={1}
                        strokeDasharray={
                          c.kind === "circle" ? undefined : "4 6"
                        }
                      />
                      <text
                        x={c.center.x}
                        y={c.center.y - c.radius + 22}
                        textAnchor="middle"
                        className="fill-on-surface-variant text-[15px] font-semibold"
                        paintOrder="stroke"
                        stroke="var(--color-surface-container-low, white)"
                        strokeWidth={4}
                      >
                        {discName(c, discs)}
                      </text>
                    </g>
                  ),
                )}
              </g>
              <g>
                {edges.map((e) => {
                  const a = positions.get(e.source);
                  const b = positions.get(e.target);
                  if (!a || !b) return null;
                  const lit =
                    neighbors !== null &&
                    (e.source === selected || e.target === selected);
                  return (
                    <line
                      key={e.id}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      className={cn(
                        e.kind === "connection"
                          ? "stroke-primary"
                          : e.kind === "group"
                            ? "stroke-info"
                            : "stroke-on-surface-variant",
                      )}
                      strokeWidth={
                        e.kind === "connection"
                          ? 2.5
                          : Math.min(6, 1 + Math.log2(e.weight))
                      }
                      strokeDasharray={
                        e.kind === "shared"
                          ? "6 5"
                          : e.kind === "group"
                            ? "2 4"
                            : undefined
                      }
                      // Faint until a contact is chosen, then only its own.
                      opacity={lit ? 0.8 : neighbors ? 0.03 : 0.12}
                    >
                      <title>{e.label}</title>
                    </line>
                  );
                })}
              </g>
              <g>
                {nodes.map((n) => {
                  const p = positions.get(n.id);
                  if (!p) return null;
                  const ties = degree.get(n.id) ?? 0;
                  // Someone with no tie yet is a smaller, quieter dot.
                  const r = ties === 0 ? 9 : 14 + Math.min(10, ties * 1.5);
                  const dim = neighbors && !neighbors.has(n.id);
                  const open = () => navigate(`/contact/${n.id}`);
                  return (
                    <g
                      key={n.id}
                      data-node
                      transform={`translate(${p.x} ${p.y})`}
                      opacity={dim ? 0.2 : 1}
                      className="cursor-pointer focus:outline-none"
                      tabIndex={0}
                      role="button"
                      aria-pressed={selected === n.id}
                      aria-label={n.name}
                      onClick={() =>
                        setSelected((s) => (s === n.id ? null : n.id))
                      }
                      onDoubleClick={open}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelected((s) => (s === n.id ? null : n.id));
                        }
                      }}
                    >
                      <circle
                        r={r + (selected === n.id ? 5 : 2.5)}
                        className={n.themeColor ? undefined : "fill-primary"}
                        fill={n.themeColor ?? undefined}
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
                      <text
                        y={r + (ties === 0 ? 13 : 16)}
                        textAnchor="middle"
                        className={cn(
                          ties === 0
                            ? "fill-on-surface-variant text-[11px] font-medium"
                            : "fill-on-surface text-[13px] font-semibold",
                        )}
                        paintOrder="stroke"
                        stroke="var(--color-surface-container-low, white)"
                        strokeWidth={4}
                      >
                        {n.name}
                      </text>
                      <title>
                        {n.company ? `${n.name}, ${n.company}` : n.name}
                      </title>
                    </g>
                  );
                })}
              </g>
              <g aria-label={myName}>
                <circle r={ME_R} className="fill-primary" />
                <text
                  y={6}
                  textAnchor="middle"
                  className="fill-on-primary text-[18px] font-bold"
                >
                  {myName.trim().charAt(0).toUpperCase()}
                </text>
                <text
                  y={ME_R + 18}
                  textAnchor="middle"
                  className="fill-on-surface text-[13px] font-semibold"
                  paintOrder="stroke"
                  stroke="var(--color-surface-container-low, white)"
                  strokeWidth={4}
                >
                  You
                </text>
              </g>
            </svg>
            {chosen && (
              <div
                className="absolute left-3 top-3 max-w-xs rounded-xl bg-surface p-3 shadow-md flex flex-col gap-1"
                role="region"
                aria-label="Chosen contact"
              >
                <p className="text-sm font-semibold text-on-surface">
                  {chosen.name}
                </p>
                <p className="text-xs text-on-surface-variant">
                  {circleOf.get(chosen.id)}
                  {" · "}
                  {(degree.get(chosen.id) ?? 0) === 1
                    ? "1 tie"
                    : `${degree.get(chosen.id) ?? 0} ties`}
                </p>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={() => navigate(`/contact/${chosen.id}`)}
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => setSelected(null)}
                  >
                    Let go
                  </button>
                </div>
              </div>
            )}
            <div className="absolute right-3 bottom-3 flex flex-col gap-1">
              <button
                type="button"
                className="btn-secondary btn-sm"
                aria-label="Zoom in"
                onClick={() => zoomBy(1.25)}
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                aria-label="Zoom out"
                onClick={() => zoomBy(0.8)}
              >
                <Minus className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                aria-label="Fit the picture"
                onClick={() => setView(HOME)}
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="absolute left-3 bottom-3 flex gap-4 text-xs text-on-surface-variant">
              <span className="flex items-center gap-1.5">
                <svg width="24" height="6" aria-hidden="true">
                  <line
                    x1="0"
                    y1="3"
                    x2="24"
                    y2="3"
                    className="stroke-primary"
                    strokeWidth={2.5}
                  />
                </svg>
                Connection
              </span>
              <span className="flex items-center gap-1.5">
                <svg width="24" height="6" aria-hidden="true">
                  <line
                    x1="0"
                    y1="3"
                    x2="24"
                    y2="3"
                    className="stroke-on-surface-variant"
                    strokeWidth={2}
                    strokeDasharray="6 5"
                  />
                </svg>
                Shared notes
              </span>
              <span className="flex items-center gap-1.5">
                <svg width="24" height="6" aria-hidden="true">
                  <line
                    x1="0"
                    y1="3"
                    x2="24"
                    y2="3"
                    className="stroke-info"
                    strokeWidth={2}
                    strokeDasharray="2 4"
                  />
                </svg>
                Same group chat
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/** A circle's name: its group chat's, else a plain one by its kind. */
function discName(
  circle: { id: string; name: string | null; kind: string },
  all: Array<{ id: string; kind: string }>,
): string {
  if (circle.kind === "loose") return "Loose ties";
  if (circle.kind === "alone") return "No ties yet";
  if (circle.name) return circle.name;
  const unnamed = all.filter((c) => c.kind === "circle");
  return `Circle ${unnamed.findIndex((c) => c.id === circle.id) + 1}`;
}
