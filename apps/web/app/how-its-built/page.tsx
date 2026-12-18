import type { Metadata } from "next";
import Link from "next/link";

import { ArchitectureDiagram } from "@/components/about/ArchitectureDiagram";
import { SectionTitle } from "@/components/ui/Card";
import { METRICS, REPO_URL, decisionUrl } from "@/lib/metrics";

// Fully static: no API calls, so it loads instantly while the free API sleeps.
export const metadata: Metadata = {
  title: "How it's built",
  description: "Architecture, design tradeoffs and measured results behind TrackSync, built on free tiers.",
};

const FEATURES = [
  {
    title: "Race analytics",
    body: [
      "The ETL downloads each session from OpenF1 and stores laps, tyre stints and each driver's fastest lap. Telemetry (about 3.7 samples a second) is resampled to 300 points a lap, so a two-driver comparison is about 6 KB.",
      "Seasons 2008-2022 come from Jolpica: lap times, positions and pit stops, but no telemetry or tyre compounds. Each race reports which data it has, and its page shows only the tabs it can fill; the lap chart for a whole race is about 6 KB.",
      "Showcase pages are built at deploy time with their data inside and refreshed daily, so the first chart appears instantly even while the API is asleep.",
    ],
    link: { href: "/races/2024/16/telemetry?session=Q&drivers=VER,NOR", label: "Open the Monza telemetry" },
  },
  {
    title: "Strategy forecaster",
    body: [
      "For each circuit the ETL fits a lap-time model: tyre degradation per compound, fuel and track evolution, pit-stop loss and safety-car rates, shrunk toward the pooled history where a circuit has little data.",
      `The API then replays the race 500 times per strategy with random safety cars, lap noise and tyre-wear variation, all strategies sharing the same random races so their differences are fair. On ${METRICS.forecaster.heldOutRaces} held-out dry races its lap-time error is ${METRICS.forecaster.modelMaeS} s, against ${METRICS.forecaster.constantMaeS} s for assuming constant pace.`,
    ],
    link: { href: "/races/2024/16/forecast", label: "Try the Monza forecast" },
  },
  {
    title: "Chat assistant",
    body: [
      "Answers come from four read-only tools: an allow-listed stats query layer (the only source of numbers), hybrid search over FIA regulations, Wikipedia and race summaries, the simulator, and charts that may only plot data those tools returned.",
      `On a ${METRICS.chat.questions}-question test set, retrieval finds the right source in the top 5 for ${METRICS.chat.retrievalHitAt5}% of rules and history questions, ${METRICS.chat.statsToolCompliance}% of stats answers use the stats tool, and ${METRICS.chat.correctness}% of answers contain the expected facts.`,
    ],
    link: { href: "/chat", label: "Ask the assistant" },
  },
];

const TRADEOFFS = [
  {
    title: "OpenF1 instead of paid live timing",
    body: "FastF1's telemetry source now needs an F1TV subscription. OpenF1's free history covers 2023 onward, which set the scope for telemetry and tyre data; 2008-2022 come from Jolpica with results, lap times and pit stops only. FastF1 stays only for Jolpica and circuit details.",
    file: "0004-session-data-from-openf1.md",
  },
  {
    title: "Heavy work happens before a request arrives",
    body: "FastF1 and model fitting run only in the scheduled ETL; the API reads precomputed rows. The race model is one NumPy package shared by both, so fitting and simulating can't drift apart.",
    file: "0001-decouple-etl-from-api.md",
  },
  {
    title: "Static pages for a sleeping API",
    body: "Render's free API sleeps after 15 idle minutes and takes up to a minute to wake. The landing page and showcase analyses are pre-built with their data, so a first-time visitor never waits.",
    file: "0010-static-showcase-ssg-isr.md",
  },
  {
    title: "Search that degrades instead of failing",
    body: "Retrieval fuses pgvector similarity with Postgres full-text ranking. Gemini embeds only 1,000 texts a day for free, so documents without vectors are still found by full-text search.",
    file: "0027-hybrid-retrieval-and-embeddings.md",
  },
  {
    title: "Several free models in turn",
    body: "Each free Groq model has its own daily token budget. The chat walks a chain of models, benches one when it is rate-limited and falls back to Gemini, so a busy model doesn't end the conversation.",
    file: "0036-multi-model-llm-chain.md",
  },
  {
    title: "Row-level security inside the API too",
    body: "Saved items and preferences are protected by Postgres row-level security. The API runs those queries as the signed-in user, so the database enforces privacy even if API code has a bug.",
    file: "0030-auth-magic-link-and-rls-in-api.md",
  },
  {
    title: "Chat history stays in the browser",
    body: "Conversations are kept in the visitor's browser, not on the server. Only daily usage counters are stored, which keeps the free database small and the privacy story simple.",
    file: "0032-chat-history-in-browser-and-usage-limits.md",
  },
];

const fmtDate = (iso: string) =>
  new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso));

const NUMBERS = [
  { value: `${METRICS.forecaster.modelMaeS} s`, label: "Forecaster lap-time error", note: `held-out races; ${METRICS.forecaster.constantMaeS} s for constant pace` },
  { value: `${METRICS.chat.correctness}%`, label: "Chat answers with the expected facts", note: `${METRICS.chat.questions}-question test set, ${fmtDate(METRICS.chat.asOf)}` },
  { value: `${METRICS.chat.retrievalHitAt5}%`, label: "Right source in the top 5", note: "rules and history questions" },
  { value: `${METRICS.latency.readP95MedianMs} ms`, label: "API p95, warm", note: `median endpoint, network included, ${fmtDate(METRICS.latency.asOf)}` },
  { value: `${METRICS.latency.simulateP95Ms} ms`, label: "Simulate p95", note: "2 strategies × 500 races" },
  { value: `${METRICS.database.usedMb} MB`, label: "Database size", note: `of the ${METRICS.database.limitMb} MB free tier` },
  {
    value: String(METRICS.tests.python + METRICS.tests.webUnit + METRICS.tests.e2e),
    label: "Automated tests",
    note: `${METRICS.tests.python} Python, ${METRICS.tests.webUnit} unit, ${METRICS.tests.e2e} browser`,
  },
  {
    value: METRICS.lighthouse.performance,
    label: "Lighthouse performance",
    note: `accessibility ${METRICS.lighthouse.accessibility}, best practices ${METRICS.lighthouse.bestPractices}, SEO ${METRICS.lighthouse.seo}, ${fmtDate(METRICS.lighthouse.asOf)}`,
  },
];

// Underlined, not only colored: links inside text must not rely on color alone (axe).
const linkClass = "text-accent underline underline-offset-2 hover:decoration-2";

export default function HowItsBuiltPage() {
  return (
    <article className="flex flex-col gap-14">
      <header className="flex max-w-2xl flex-col gap-4">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">How it&apos;s built</h1>
        <p className="text-muted">
          TrackSync is a portfolio project: an F1 analytics site with race analytics, a strategy
          simulator and a chat assistant, built to run for $0 a month. Every free tier became a
          design constraint: an API that sleeps, a 500 MB database, rate-limited AI models.
          This page shows how the parts fit and what those limits shaped.
        </p>
      </header>

      <section aria-labelledby="architecture" className="flex flex-col gap-4">
        <SectionTitle id="architecture">Architecture</SectionTitle>
        <ArchitectureDiagram />
      </section>

      <section aria-labelledby="features" className="flex flex-col gap-4">
        <SectionTitle id="features">How the main features work</SectionTitle>
        <div className="grid gap-4 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
              <h3 className="font-medium">{f.title}</h3>
              {f.body.map((p) => (
                <p key={p.slice(0, 24)} className="text-sm text-muted">
                  {p}
                </p>
              ))}
              <Link href={f.link.href} className={`mt-auto text-sm ${linkClass}`}>
                {f.link.label}
              </Link>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="tradeoffs" className="flex flex-col gap-4">
        <SectionTitle id="tradeoffs">Key tradeoffs</SectionTitle>
        <ul className="grid gap-x-8 gap-y-6 md:grid-cols-2">
          {TRADEOFFS.map((t) => (
            <li key={t.file} className="flex flex-col gap-1">
              <h3 className="font-medium">{t.title}</h3>
              <p className="text-sm text-muted">{t.body}</p>
              <a href={decisionUrl(t.file)} className={`text-sm ${linkClass}`} rel="noreferrer">
                Decision {t.file.slice(0, 4)}
              </a>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">
          These are {TRADEOFFS.length} of {METRICS.decisions} decision records, each with the
          options considered and the consequences, in the{" "}
          <a href={`${REPO_URL}/tree/main/docs/decisions`} className={linkClass} rel="noreferrer">
            repository
          </a>
          .
        </p>
      </section>

      <section aria-labelledby="numbers" className="flex flex-col gap-4">
        <SectionTitle id="numbers">By the numbers</SectionTitle>
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border lg:grid-cols-4">
          {NUMBERS.map((n) => (
            <div key={n.label} className="flex flex-col gap-1 bg-surface p-4">
              <dt className="order-2 text-sm">{n.label}</dt>
              <dd className="order-1 text-2xl font-semibold tabular-nums tracking-tight">{n.value}</dd>
              <dd className="order-3 text-xs text-subtle">{n.note}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-muted">
          Measured snapshots, with dates. How each was measured is in the{" "}
          <a href={`${REPO_URL}#readme`} className={linkClass} rel="noreferrer">
            README
          </a>{" "}
          and the evaluation folders.
        </p>
      </section>

      <section aria-labelledby="data" className="flex max-w-2xl flex-col gap-3">
        <SectionTitle id="data">Data and licences</SectionTitle>
        <p className="text-sm text-muted">
          Session data from <a href="https://openf1.org" className={linkClass} rel="noreferrer">OpenF1</a>{" "}
          (CC BY-NC-SA 4.0); results and standings from{" "}
          <a href="https://github.com/jolpica/jolpica-f1" className={linkClass} rel="noreferrer">Jolpica-F1</a>{" "}
          through FastF1; circuit corners from MultiViewer. The assistant quotes FIA regulations
          and Wikipedia (CC BY-SA 4.0, attributed in each answer). The database keeps
          aggregates and downsampled traces only, never raw telemetry.
        </p>
        <p className="text-sm text-muted">
          The code, tests, evaluation sets and test log are on{" "}
          <a href={REPO_URL} className={linkClass} rel="noreferrer">GitHub</a>.
        </p>
      </section>
    </article>
  );
}
