/**
 * What the Connections picture holds: its circles and top tags (each a
 * highlight to press on and off) and its people, the most tied first. From
 * `lg` it is the page's `SidePanel`, as on the map; below `lg` the same
 * content opens in a bottom sheet.
 */
import { useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { BarChart3, CircleDot, Tag, X, type LucideIcon } from "lucide-react";
import {
  SIDE_PANEL_SCROLLER,
  SidePanel,
} from "../../components/layout/SidePanel";
import { Modal } from "../../components/ui/Modal";
import { Segmented, type SegmentedOption } from "../../components/ui/Segmented";
import { useMediaQuery, WIDE_QUERY } from "../../hooks/useMediaQuery";
import { SECTION_HEADING, SELECTED_TINT } from "../../lib/styles";
import { cn } from "../../lib/utils";
import { fallbackAvatarUrl } from "../../lib/avatar";

const TITLE = "Network insights";

type View = "summary" | "people";

const VIEWS: readonly SegmentedOption<View>[] = [
  { value: "summary", label: "Summary" },
  { value: "people", label: "People" },
];

const GROUP_HEADING = cn(SECTION_HEADING, "flex items-center gap-1.5 mb-1");

export interface CircleRow {
  id: string;
  name: string;
  color: string;
  count: number;
}

export interface PersonRow {
  id: string;
  name: string;
  avatarUrl: string | null;
  circle: string;
  color: string;
  ties: number;
}

/** What is lit: a circle or a tag, by its key. */
export type Highlight = { kind: "circle" | "tag"; key: string } | null;

interface Props {
  isOpen: boolean;
  onToggle: (open: boolean) => void;
  stats: { people: number; ties: number; circles: number };
  circles: CircleRow[];
  tags: Array<{ name: string; count: number }>;
  people: PersonRow[];
  highlight: Highlight;
  onHighlight: (highlight: Highlight) => void;
  onSelectPerson: (id: string) => void;
}

export const NetworkInsightsPane = ({ isOpen, onToggle, ...rest }: Props) => {
  const isWide = useMediaQuery(WIDE_QUERY);
  const [view, setView] = useState<View>("summary");
  const viewSwitch = (
    <Segmented<View>
      options={VIEWS}
      value={view}
      onChange={setView}
      label="Insights view"
      className="shrink-0 self-start"
    />
  );
  const content =
    view === "summary" ? <Summary {...rest} /> : <People {...rest} />;
  return (
    <>
      <SidePanel
        id="network-insights"
        title={TITLE}
        icon={BarChart3}
        inset="overlay"
        open={isWide && isOpen}
        onOpenChange={onToggle}
        shortcut="I"
        titleHidden
        lead={isWide && viewSwitch}
      >
        {isWide && content}
      </SidePanel>
      {!isWide && (
        <Modal
          isOpen={isOpen}
          onClose={() => onToggle(false)}
          title={TITLE}
          size="md"
        >
          <div className="flex flex-col gap-4 h-[70vh] max-h-[560px]">
            {viewSwitch}
            {content}
          </div>
        </Modal>
      )}
    </>
  );
};

type ContentProps = Omit<Props, "isOpen" | "onToggle">;

const Summary = ({
  stats,
  circles,
  tags,
  highlight,
  onHighlight,
}: ContentProps) => (
  <div className={cn(SIDE_PANEL_SCROLLER, "space-y-5")}>
    <dl className="grid grid-cols-3 gap-2">
      {(
        [
          ["People", stats.people],
          ["Ties", stats.ties],
          ["Circles", stats.circles],
        ] as const
      ).map(([label, value]) => (
        <div
          key={label}
          className="rounded-xl bg-surface-container-high/60 border border-outline-variant/30 px-2.5 py-2"
        >
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
            {label}
          </dt>
          <dd className="text-lg font-bold tabular-nums text-on-surface">
            {value.toLocaleString()}
          </dd>
        </div>
      ))}
    </dl>
    <Bars
      title="Circles"
      icon={CircleDot}
      kind="circle"
      items={circles.map((c) => ({
        key: c.id,
        name: c.name,
        count: c.count,
        color: c.color,
      }))}
      highlight={highlight}
      onHighlight={onHighlight}
    />
    <Bars
      title="Top tags"
      icon={Tag}
      kind="tag"
      items={tags.map((t) => ({ key: t.name, name: t.name, count: t.count }))}
      highlight={highlight}
      onHighlight={onHighlight}
    />
  </div>
);

/** One group: a bar per value, each a highlight to press on and off. */
const Bars = ({
  title,
  icon: Icon,
  kind,
  items,
  highlight,
  onHighlight,
}: {
  title: string;
  icon: LucideIcon;
  kind: "circle" | "tag";
  items: Array<{ key: string; name: string; count: number; color?: string }>;
  highlight: Highlight;
  onHighlight: (highlight: Highlight) => void;
}) => {
  if (items.length === 0) return null;
  const most = Math.max(...items.map((item) => item.count), 1);
  return (
    <section>
      <h3 className={GROUP_HEADING}>
        <Icon className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
        {title}
      </h3>
      <ul>
        {items.map((item) => {
          const on = highlight?.kind === kind && highlight.key === item.key;
          return (
            <li key={item.key}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onHighlight(on ? null : { kind, key: item.key })}
                aria-label={`Show ${item.name}, ${item.count}`}
                className={cn(
                  "hit-area state-layer w-full rounded-lg px-2 py-1.5 text-left cursor-pointer",
                  on && SELECTED_TINT,
                )}
              >
                <span className="flex items-center justify-between gap-2 text-xs font-medium mb-1">
                  <span className="flex items-center gap-1.5 min-w-0">
                    {item.color && (
                      <span
                        aria-hidden="true"
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ background: item.color }}
                      />
                    )}
                    <span className={cn("truncate", !on && "text-on-surface")}>
                      {item.name}
                    </span>
                  </span>
                  <span className="flex items-center gap-1 text-on-surface-variant font-bold tabular-nums shrink-0">
                    {item.count}
                    {on && <X className="w-3 h-3" aria-hidden="true" />}
                  </span>
                </span>
                <span className="block h-1.5 rounded-sm bg-surface-container-highest overflow-hidden">
                  <span
                    className="block h-full rounded-sm bg-primary"
                    style={{
                      width: `${Math.max(4, Math.round((item.count / most) * 100))}%`,
                      background: item.color,
                    }}
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

const ROW_HEIGHT = 52;

/** The people, the most tied first. Virtualized: a network can be large. */
const People = ({ people, onSelectPerson }: ContentProps) => {
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useVirtualizer({
    count: people.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 6,
  });
  return (
    <div ref={scroller} className={SIDE_PANEL_SCROLLER}>
      <ul
        aria-label="People in the picture"
        className="relative"
        style={{ height: rows.getTotalSize() }}
      >
        {rows.getVirtualItems().map((row) => {
          const person = people[row.index];
          if (!person) return null;
          return (
            <li
              key={person.id}
              className="absolute inset-x-0 top-0"
              style={{
                height: row.size,
                transform: `translateY(${row.start}px)`,
              }}
            >
              <button
                type="button"
                onClick={() => onSelectPerson(person.id)}
                className="state-layer w-full h-full flex items-center gap-2.5 px-2 rounded-lg text-left cursor-pointer"
              >
                <img
                  src={person.avatarUrl || fallbackAvatarUrl(person.name)}
                  alt=""
                  className="w-9 h-9 rounded-full object-cover shrink-0 ring-2"
                  style={{ ["--tw-ring-color" as string]: person.color }}
                />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-on-surface truncate">
                    {person.name}
                  </span>
                  <span className="block text-xs text-on-surface-variant truncate">
                    {person.circle}
                  </span>
                </span>
                <span className="px-2 py-0.5 rounded-md text-[11px] font-bold tabular-nums shrink-0 bg-surface-container-highest text-on-surface-variant">
                  {person.ties === 1 ? "1 tie" : `${person.ties} ties`}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
