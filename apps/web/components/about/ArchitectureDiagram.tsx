// How data flows through TrackSync, as an inline SVG (no chart or diagram library). Two
// layouts from one list of boxes: left to right from `sm` up, top to bottom on phones.
// Colors are tokens only; our own services get the accent outline, third parties a gray one.

type Box = { id: string; title: string; lines: string[]; ours?: boolean };

const BOXES: Record<string, Box> = {
  sources: { id: "sources", title: "Data sources", lines: ["OpenF1: laps, telemetry", "Jolpica-F1: results", "FIA rules, Wikipedia"] },
  etl: { id: "etl", title: "ETL · GitHub Actions", lines: ["Daily + weekly cron", "Fits the race model", "Embeds documents"], ours: true },
  db: { id: "db", title: "Supabase", lines: ["Postgres + pgvector", "Auth (magic link)", "Row-level security"] },
  api: { id: "api", title: "API · FastAPI, Render", lines: ["Reads, votes, laps", "Race simulator", "Chat agent + tools"], ours: true },
  llm: { id: "llm", title: "LLM providers", lines: ["Groq models in turn", "Gemini as fallback"] },
  web: { id: "web", title: "Web · Next.js, Vercel", lines: ["Static showcase pages", "Charts, chat, games"], ours: true },
};

type Placed = Box & { x: number; y: number; w: number; h: number };
type Edge = { from: string; to: string; label?: string; dashed?: boolean };

const EDGES: Edge[] = [
  { from: "sources", to: "etl" },
  { from: "etl", to: "db", label: "upserts" },
  { from: "db", to: "api", label: "SQL" },
  { from: "api", to: "llm", dashed: true },
  { from: "api", to: "web", label: "JSON" },
];

// Boxes are 200 wide: titles up to ~21 characters, lines up to ~24, at the sizes below.
const W = 200;
const H = 92;
const WIDE: Record<string, [number, number]> = {
  sources: [8, 8], etl: [224, 8], db: [440, 8], api: [656, 8], web: [872, 8], llm: [656, 144],
};
// Phones: one column; the API -> LLM arrow goes round the right of the Web box.
const TALL: Record<string, [number, number]> = {
  sources: [64, 8], etl: [64, 136], db: [64, 264], api: [64, 392], web: [64, 520], llm: [64, 648],
};
const TALL_SIDE_EDGES = new Set(["api-llm"]);

function place(layout: Record<string, [number, number]>): Record<string, Placed> {
  return Object.fromEntries(
    Object.entries(BOXES).map(([id, b]) => [id, { ...b, x: layout[id][0], y: layout[id][1], w: W, h: H }]),
  );
}

/** A connector between the facing edges of two boxes, with an arrowhead. `side` routes it
 * out of the right edge and back in, to pass a box in between. */
function connector(a: Placed, b: Placed, side = false) {
  if (side) {
    const x = a.x + a.w;
    const ya = a.y + a.h / 2;
    const yb = b.y + b.h / 2;
    return { d: `M${x},${ya} L${x + 22},${ya} L${x + 22},${yb} L${x + 2},${yb}`, lx: x + 26, ly: (ya + yb) / 2, anchor: "start" as const };
  }
  const vertical = Math.abs(a.x - b.x) < 1;
  if (vertical) {
    const down = b.y > a.y;
    const x = a.x + a.w / 2;
    const y1 = down ? a.y + a.h : a.y;
    const y2 = down ? b.y - 2 : b.y + b.h + 2;
    return { d: `M${x},${y1} L${x},${y2}`, lx: x + 8, ly: (y1 + y2) / 2 + 4, anchor: "start" as const };
  }
  const y = a.y + a.h / 2;
  const x1 = a.x + a.w;
  const x2 = b.x - 2;
  return { d: `M${x1},${y} L${x2},${y}`, lx: (x1 + x2) / 2, ly: y - 8, anchor: "middle" as const };
}

function Diagram({
  layout,
  width,
  height,
  className,
  sideEdges = new Set<string>(),
  labels = true,
}: {
  layout: Record<string, [number, number]>;
  width: number;
  height: number;
  className: string;
  sideEdges?: Set<string>;
  /** Arrow labels need room: on in the tall layout, off in the wide one (16-unit gaps). */
  labels?: boolean;
}) {
  const boxes = place(layout);
  const arrowId = `arrow-${width}`; // both layouts are in the DOM; ids must differ
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={className} aria-hidden focusable="false">
      <defs>
        <marker id={arrowId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="var(--color-text-subtle)" />
        </marker>
      </defs>
      {EDGES.map((e) => {
        const c = connector(boxes[e.from], boxes[e.to], sideEdges.has(`${e.from}-${e.to}`));
        return (
          <g key={`${e.from}-${e.to}`}>
            <path d={c.d} stroke="var(--color-text-subtle)" strokeWidth={1.5} fill="none" strokeDasharray={e.dashed ? "4 4" : undefined} markerEnd={`url(#${arrowId})`} />
            {labels && e.label && (
              <text x={c.lx} y={c.ly} textAnchor={c.anchor} fontSize={11} fill="var(--color-text-muted)">
                {e.label}
              </text>
            )}
          </g>
        );
      })}
      {Object.values(boxes).map((b) => (
        <g key={b.id}>
          <rect
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
            rx={8}
            fill="var(--color-surface)"
            stroke={b.ours ? "var(--color-accent)" : "var(--color-border-strong)"}
            strokeWidth={b.ours ? 1.5 : 1}
          />
          <text x={b.x + 12} y={b.y + 22} fontSize={13} fontWeight={600} fill="var(--color-text)">
            {b.title}
          </text>
          {b.lines.map((line, i) => (
            <text key={line} x={b.x + 12} y={b.y + 42 + i * 16} fontSize={11.5} fill="var(--color-text-muted)">
              {line}
            </text>
          ))}
        </g>
      ))}
    </svg>
  );
}

export function ArchitectureDiagram() {
  return (
    <figure className="flex flex-col gap-4" aria-labelledby="arch-caption">
      <div role="img" aria-labelledby="arch-caption">
        <Diagram layout={WIDE} width={1080} height={244} labels={false} className="hidden h-auto w-full sm:block" />
        <Diagram layout={TALL} width={312} height={748} sideEdges={TALL_SIDE_EDGES} className="mx-auto h-auto w-full max-w-sm sm:hidden" />
      </div>
      <figcaption id="arch-caption" className="text-sm text-muted">
        Data flows left to right: a scheduled ETL job pulls race data and documents into Supabase;
        the API reads it, runs the simulator and the chat agent (which calls the LLM providers);
        the web app shows it. Boxes outlined in the accent color are TrackSync&apos;s own code.
      </figcaption>
    </figure>
  );
}
