import { existsSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { CLOSED_AT, CLOSED_VERDICT, mockVerdict, OPEN_AT, OPEN_VERDICT } from "./verdictMocks";

/**
 * Collect JS errors and failed requests during a test. Next prefetches linked race pages in
 * the background (`_rsc` requests); in fixture mode non-showcase races have no snapshot and
 * 404, which is expected here and harmless in production, so those are ignored. The
 * browser's generic "Failed to load resource" console line is replaced by the response check.
 */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    const url = new URL(r.url());
    if (r.status() >= 400 && !url.searchParams.has("_rsc")) errors.push(`${r.status()} ${url.pathname}`);
  });
  return errors;
}

async function noHorizontalOverflow(page: Page) {
  // clientWidth, not innerWidth: on a mobile viewport Chrome zooms out to fit wide content,
  // so innerWidth grew with the overflow and this check could never fail (found 2026-12-21).
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, "page must not scroll sideways").toBeLessThanOrEqual(1);
}

async function shot(page: Page, name: string, scheme: string) {
  const project = test.info().project.name;
  await page.screenshot({ path: `test-results/shots/${project}-${scheme}-${name}.png`, fullPage: true });
}

// The API's /chat (a dead port in e2e), not the site's /chat page (decision 0033).
const API_CHAT = (url: URL) => url.port === "9" && url.pathname === "/chat";

// Playwright runs from apps/web (package is ESM, so no __dirname).
const fixture = (name: string) => existsSync(path.join(process.cwd(), "fixtures", "api", name));

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    // Why: the landing page is the first thing a reviewer sees and must work with the API asleep.
    test(`landing page renders examples and countdown (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Start with an example" })).toBeVisible();
      await expect(page.locator("section[aria-labelledby=examples] li")).toHaveCount(6);
      await expect(page.getByText(/not affiliated with/i)).toBeVisible();
      await noHorizontalOverflow(page);
      await shot(page, "landing", scheme);
      expect(errors).toEqual([]);
    });

    // Why: the "latest race" card is derived from the season's events (no longer hard-coded),
    // and its strategy page is pre-built so it opens while the API sleeps. The fixtures were
    // recorded when São Paulo (Brazilian GP, round 20) was the latest race.
    test(`latest race card follows the data and opens a pre-built page (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/");
      const card = page.getByRole("link", { name: /Latest race: 2026 Brazilian Grand Prix/ });
      await expect(card).toHaveAttribute("href", "/races/2026/20/strategy?session=R");
      await card.click();
      await expect(page).toHaveURL(/\/races\/2026\/20\/strategy/);
      await expect(page.locator("figure[aria-label^='Tire strategy']")).toBeVisible();
      expect(errors).toEqual([]);
    });

    // Why: the "How it's built" page is part of Milestone 4's acceptance; it is fully static
    // (no API), its diagram must fit phones, and its decision links must point at the repo.
    test(`how it's built page explains the architecture (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/how-its-built");
      await expect(page.getByRole("heading", { level: 1, name: "How it's built" })).toBeVisible();
      for (const name of ["Architecture", "How the main features work", "Built after the core", "Key tradeoffs", "By the numbers", "Data and licences"]) {
        await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
      }
      const diagram = page.getByRole("img", { name: /Data flows left to right/ });
      await expect(diagram).toBeVisible();
      await expect(diagram.locator("svg:visible")).toHaveCount(1); // one layout per screen size
      await expect(page.getByRole("link", { name: "Decision 0004" })).toHaveAttribute(
        "href",
        "https://github.com/AchintyaShah25/TrackSync/blob/main/docs/decisions/0004-session-data-from-openf1.md",
      );
      // The v2 features (built after Milestone 4) link to something to try and to their decision.
      await expect(page.getByRole("link", { name: "Drive Monza" })).toHaveAttribute("href", "/play/monza");
      await expect(page.getByRole("link", { name: "Decision 0056" })).toHaveAttribute(
        "href",
        "https://github.com/AchintyaShah25/TrackSync/blob/main/docs/decisions/0056-embedding-cutoffs-and-filtered-search.md",
      );
      await expect(page.getByRole("contentinfo").getByRole("link", { name: "How it's built" })).toBeVisible();
      await noHorizontalOverflow(page);
      await shot(page, "how-its-built", scheme);
      expect(errors).toEqual([]);
    });

    // Why: the telemetry comparison is the headline chart; it must draw all four panels
    // from build-time data without any API call.
    test(`telemetry showcase draws four synced panels (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/races/2024/16/telemetry?session=Q&drivers=VER,NOR");
      const figure = page.locator("figure[aria-label^='Telemetry comparison']");
      await expect(figure).toBeVisible();
      await expect(figure.locator("svg.recharts-surface")).toHaveCount(4);
      await expect(figure.locator(".recharts-line")).toHaveCount(8); // 4 panels × 2 drivers
      await expect(page.getByText("Gap")).toBeVisible();
      await noHorizontalOverflow(page);
      await shot(page, "telemetry", scheme);
      expect(errors).toEqual([]);
    });

    // Why: the strategy timeline must show one bar row per classified driver.
    test(`strategy showcase draws stint bars (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/races/2024/21/strategy");
      const figure = page.locator("figure[aria-label^='Tire strategy']");
      await expect(figure).toBeVisible();
      expect(await figure.locator(".recharts-bar-rectangle").count()).toBeGreaterThan(20);
      await expect(page.getByRole("list", { name: "Compounds" })).toContainText("Inter");
      await noHorizontalOverflow(page);
      await shot(page, "strategy", scheme);
      expect(errors).toEqual([]);
    });

    // Why: the Laps tab is the only chart for 2008-2022 races (decision 0046); the 2008
    // showcase must draw every car's line and the lap-time chart from build-time data.
    test(`laps showcase draws positions and lap times (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/races/2008/18/laps");
      const positions = page.locator("figure[aria-label^='Race positions lap by lap']");
      await expect(positions).toBeVisible();
      // 18 of 20 cars: Coulthard and Piquet crashed on lap 1 and have no timed lap.
      expect(await positions.locator(".recharts-line").count()).toBe(18);
      await expect(positions).toHaveAttribute("aria-label", /Felipe Massa finished first/);
      const times = page.locator("figure[aria-label^='Lap times']");
      await expect(times.locator(".recharts-line")).toHaveCount(3); // HAM, MAS, GLO preset
      await expect(page.getByText("Pit stops aren't recorded before 2011.")).toBeVisible();
      // Race pace (decision 0051): one box per driver with enough clean laps, fastest first.
      const pace = page.locator("figure[aria-label^='Race pace on clean laps']");
      await expect(pace).toBeVisible();
      expect(await pace.locator(".recharts-bar-rectangle").count()).toBeGreaterThanOrEqual(15);
      await page.getByRole("radio", { name: "All laps" }).click();
      await expect(page).toHaveURL(/laps=all/);
      // The toggle must change the chart, not just the URL (parseChoice bug, decision 0051).
      await expect(page.getByText("Every timed lap, including pit stops")).toBeVisible();
      await noHorizontalOverflow(page);
      await shot(page, "laps", scheme);
      expect(errors).toEqual([]);
    });

    // Why: the replay (decision 0052) must draw every car from build-time data, play, pause
    // and scrub, keep the timing tower in step, and make the moment shareable.
    test(`replay plays, pauses and scrubs (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/races/2024/16/replay");
      const map = page.locator("svg[aria-label^='Race replay map']");
      await expect(map).toBeVisible();
      expect(await map.locator("[data-car]").count()).toBeGreaterThanOrEqual(19);
      const readout = page.getByTestId("replay-lap");
      await expect(readout).toHaveText("Lap 1 / 53");
      const rows = page.getByRole("table", { name: "Running order" }).locator("tbody tr");
      expect(await rows.count()).toBeGreaterThanOrEqual(19);
      await page.getByRole("radio", { name: "60×" }).click();
      await expect(page).toHaveURL(/speed=60/);
      await page.getByRole("button", { name: "Play" }).click();
      await expect(readout).toHaveText(/Lap ([2-9]|\d\d) \/ 53/, { timeout: 15_000 });
      await page.getByRole("button", { name: "Pause" }).click();
      await page.getByRole("slider").fill("9");
      await expect(readout).toHaveText("Lap 10 / 53");
      await expect(page).toHaveURL(/lap=10/);
      await expect(rows.first()).toContainText("Leader");
      await noHorizontalOverflow(page);
      await shot(page, "replay", scheme);
      expect(errors).toEqual([]);
    });

    // Why: the wet 2024 São Paulo race had a VSC (laps 27-28) and a safety car with a red
    // flag (laps 30-43); the badge must follow the leader's lap (decision 0052).
    test(`replay shows safety-car periods (${scheme})`, async ({ page }) => {
      await page.goto("/races/2024/21/replay?lap=35");
      await expect(page.getByTestId("replay-lap")).toHaveText("Lap 35 / 69");
      await expect(page.getByText("Safety car", { exact: true })).toBeVisible();
      await page.getByRole("slider").fill("26.5");
      await expect(page.getByText("Virtual safety car", { exact: true })).toBeVisible();
      await page.getByRole("slider").fill("50");
      await expect(page.getByText(/^(Virtual s|S)afety car$/)).toHaveCount(0);
    });

    // Why: predictions (decision 0053) open by themselves when a calendar loads; until then
    // the page must explain the off-season, show the rules and the (empty) leaderboard, and
    // the header must still fit a phone with the extra link.
    test(`predict page explains the off-season (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/");
      // The header link on wider screens, the footer link on phones (the header is full there).
      const wide = test.info().project.name === "desktop";
      const link = wide
        ? page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Predict" })
        : page.getByRole("contentinfo").getByRole("link", { name: "Predict the podium" });
      await link.click();
      await expect(page).toHaveURL(/\/predict$/);
      await expect(page.getByRole("heading", { name: "Predict the podium" })).toBeVisible();
      await expect(page.getByRole("list", { name: "Scoring" })).toContainText("Up to 18 a race");
      await expect(page.getByText("No race to predict right now")).toBeVisible();
      await expect(page.getByRole("heading", { name: "2026 leaderboard" })).toBeVisible();
      await expect(page.getByText("No scores yet")).toBeVisible();
      await noHorizontalOverflow(page);
      await shot(page, "predict", scheme);
      expect(errors).toEqual([]);
    });

    // Why: the fan verdict (decision 0055) appears only around a race's window; while it is
    // open a signed-out fan sees the voter count and a sign-in link, but not the split.
    test(`fan verdict invites votes after the race (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await mockVerdict(page, OPEN_VERDICT, OPEN_AT);
      await page.goto("/races/2024/16");
      const card = page.locator("section[aria-labelledby=fan-verdict]");
      await expect(card.getByRole("heading", { name: "Fan verdict" })).toBeVisible();
      await expect(card.getByText("7 fans have voted")).toBeVisible();
      await expect(card.getByText(/Voting closes .*\(in 2 d 21 h\)/)).toBeVisible();
      await expect(card.getByRole("link", { name: "Sign in to vote" })).toHaveAttribute(
        "href",
        "/login?next=%2Fraces%2F2024%2F16",
      );
      await expect(card.getByRole("heading", { name: /so far/ })).toHaveCount(0);
      await noHorizontalOverflow(page);
      await shot(page, "verdict-open", scheme);
      expect(errors).toEqual([]);
    });

    // Why: once voting closes everyone sees the driver of the day and the rating, drawn
    // from the totals; this is the feature's lasting record on the race page.
    test(`fan verdict shows the final result (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await mockVerdict(page, CLOSED_VERDICT, CLOSED_AT);
      await page.goto("/races/2024/16");
      const card = page.locator("section[aria-labelledby=fan-verdict]");
      await expect(card.getByText("20 fans voted")).toBeVisible();
      await expect(card.getByText("Charles Leclerc (55%)")).toBeVisible();
      await expect(card.locator("figure[aria-label^='Driver of the day votes']")).toHaveAttribute(
        "aria-label",
        /Charles Leclerc 55%, Oscar Piastri 30%, Lando Norris 15%/,
      );
      // Three drivers, plus four star bars: nobody gave one star, and an empty bar draws nothing.
      expect(await card.locator(".recharts-bar-rectangle").count()).toBe(3 + 4);
      await expect(card.getByText("4.2", { exact: true })).toBeVisible();
      await expect(card.getByText("/ 5 from 18 ratings")).toBeVisible();
      await noHorizontalOverflow(page);
      await shot(page, "verdict-closed", scheme);
      expect(errors).toEqual([]);
    });

    // Why: the racing game (decision 0054) must list every playable circuit and drive with
    // the keyboard (or touch on phones) from build-time track data, with the API asleep.
    test(`racing game lists circuits and drives (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/play");
      await expect(page.getByRole("heading", { name: "Drive a circuit" })).toBeVisible();
      expect(await page.locator("a[href^='/play/']").count()).toBeGreaterThanOrEqual(20);
      await noHorizontalOverflow(page);
      await page.locator("a[href='/play/monza']").click();
      await expect(page.getByRole("heading", { name: /Monza/, level: 1 })).toBeVisible();
      // Time trials (decision 0054): an empty all-time board and a sign-in prompt for guests.
      await expect(page.getByRole("heading", { name: "Leaderboard" })).toBeVisible();
      await expect(page.getByText("No times yet")).toBeVisible();
      await expect(page.getByText("to put your valid laps on the leaderboard")).toBeVisible();
      const speed = page.getByTestId("hud-speed");
      await expect(speed).toHaveText("144 km/h"); // the flying start, 40 m/s, waiting for Start
      await page.getByRole("button", { name: "Start", exact: true }).click();
      const mobile = test.info().project.name === "mobile";
      if (mobile) {
        await expect(page.getByRole("button", { name: "Brake" })).toBeVisible(); // auto-throttle
      } else {
        await page.getByRole("application").press("ArrowUp"); // focus stays on the game
        await page.keyboard.down("ArrowUp");
      }
      await expect.poll(async () => parseInt((await speed.textContent()) ?? "0", 10), { timeout: 5000 }).toBeGreaterThan(170);
      if (!mobile) {
        await page.keyboard.up("ArrowUp");
        await page.getByRole("application").press("p");
        await expect(page.getByText("Paused", { exact: true })).toBeVisible();
      }
      await noHorizontalOverflow(page);
      await shot(page, "game", scheme);
      expect(errors).toEqual([]);
    });

    // Why: race-week winners are listed once boards freeze (decision 0054); before the
    // first race week the page must explain when it fills.
    test(`hall of fame explains it fills with race weeks (${scheme})`, async ({ page }) => {
      await page.goto("/play");
      await page.getByRole("link", { name: "Hall of fame" }).click();
      await expect(page.getByRole("heading", { name: "Hall of fame", level: 1 })).toBeVisible();
      await expect(page.getByText("No race weeks yet")).toBeVisible();
      await noHorizontalOverflow(page);
    });

    // Why: tabs follow each race's data (decision 0046): a 2008 race has no telemetry,
    // strategy, forecast or map, while a 2024 race keeps all six views.
    test(`race tabs follow the data each season has (${scheme})`, async ({ page }) => {
      const tabs = page.getByRole("navigation", { name: "Race views" }).getByRole("link");
      await page.goto("/races/2008/18");
      await expect(tabs).toHaveText(["Results", "Laps"]);
      await page.goto("/races/2024/16");
      await expect(tabs).toHaveText(["Results", "Laps", "Telemetry", "Strategy", "Forecast", "Track map", "Replay"]);
      await page.goto("/races/2008/18/telemetry");
      await expect(page.getByText("Not recorded for this season")).toBeVisible();
      await page.goto("/races/2008/18/replay");
      await expect(page.getByText("Replays start in 2023")).toBeVisible();
      await page.goto("/seasons/2008");
      await expect(page.getByText(/Telemetry, tyre compounds and track maps start in 2023/)).toBeVisible();
    });

    // Why: results and standings tables are the plain-data backbone of the site.
    test(`race results and season standings render (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/races/2024/16");
      await expect(page.getByRole("heading", { name: "Race" })).toBeVisible();
      expect(await page.locator("table").first().locator("tbody tr").count()).toBeGreaterThanOrEqual(19);
      // Long after its window, a race page shows no fan verdict and makes no call for it.
      await expect(page.locator("section[aria-labelledby=fan-verdict]")).toHaveCount(0);
      await noHorizontalOverflow(page);
      await shot(page, "results", scheme);
      await page.goto("/seasons/2024");
      await expect(page.getByRole("heading", { name: "Drivers" })).toBeVisible();
      // Teammate battles (decision 0051): one split bar per pair, switchable to points.
      await expect(page.getByRole("heading", { name: "Teammate battles" })).toBeVisible();
      const h2h = page.locator("figure[aria-label^='Teammate head-to-head']");
      await expect(h2h).toHaveAttribute("aria-label", /in qualifying, 2024\. McLaren: Lando Norris \d+, Oscar Piastri \d+/);
      expect(await h2h.locator(".recharts-bar-rectangle").count()).toBeGreaterThanOrEqual(20); // 2 per pair
      await expect(page.getByText(/Fewer than 3 rounds together: .*BEA/)).toBeVisible();
      await page.getByRole("radio", { name: "Points" }).click();
      await expect(page).toHaveURL(/h2h=points/);
      await expect(h2h).toHaveAttribute("aria-label", /in points, 2024/);
      await noHorizontalOverflow(page);
      await shot(page, "season", scheme);
      expect(errors).toEqual([]);
    });

    // Why: the outcome fan chart is the project's signature visual (SPEC M2). The showcase
    // forecast is simulated at build time, so it must render fully with the API asleep.
    test(`forecast showcase draws the fan chart and odds (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/races/2024/16/forecast");
      const fan = page.locator("figure[aria-label^='Strategy forecast for Oscar Piastri']");
      await expect(fan).toBeVisible();
      expect(await fan.locator(".recharts-area").count()).toBeGreaterThanOrEqual(4); // 2 strategies × 2 bands
      await expect(fan.locator(".recharts-line")).toHaveCount(2);
      await expect(page.locator("figure[aria-label^='Finishing position odds']")).toBeVisible();
      await expect(page.getByText(/than the real strategy \(median\)/).first()).toBeVisible();
      await expect(page.getByRole("tab", { name: "Forecast" }).or(page.getByRole("link", { name: "Forecast" }))).toHaveAttribute(
        "aria-current",
        "page",
      );
      await noHorizontalOverflow(page);
      await shot(page, "forecast", scheme);
      expect(errors).toEqual([]);
    });

    // Why: illegal or short strategies are blocked in the browser before any API call
    // (user decision: block, don't just warn).
    test(`forecast builder validates strategies (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/races/2024/16/forecast");
      const simulate = page.getByRole("button", { name: "Simulate" });
      await expect(simulate).toBeDisabled(); // nothing changed yet
      await page.getByRole("button", { name: "Strategy A, stint 2 laps: one fewer" }).click();
      await expect(page.getByText("1 more lap needed (race is 53).")).toBeVisible();
      await expect(simulate).toBeDisabled();
      const radios = page.getByRole("radiogroup", { name: "Strategy A, stint 2 compound" });
      await page.getByRole("button", { name: "Strategy A, stint 2 laps: one more" }).click();
      await radios.getByRole("radio", { name: "M" }).click();
      await expect(page.getByText("A dry race must use at least two different compounds.")).toBeVisible();
      await radios.getByRole("radio", { name: "H" }).click();
      await expect(page.getByText(/must use at least two/)).toHaveCount(0);
      expect(errors).toEqual([]);
    });

    // Why: the chat agent is the third hero feature. The API is a dead port in e2e, so /chat
    // is mocked at the browser (decision 0033); this checks the UI contract: cited sources,
    // licence lines, an inline chart and the privacy notice, on desktop and mobile.
    test(`chat renders a cited answer with a chart (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.route(API_CHAT, (route) =>
        route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            answer: "Cars must queue behind the **safety car** within ten car lengths [1].\n\n- Norris finished ahead 16 times [2]",
            sources: [
              { n: 1, title: "2026 F1 Sporting Regulations", section: "Article B5.13 Safety Car (SC)", url: "https://www.fia.com/x.pdf", license: "© FIA. Excerpt quoted for reference.", source: "fia", excerpt: "…" },
              { n: 2, title: "2024 Formula One World Championship", section: "Season summary", url: "https://en.wikipedia.org/wiki/2024_Formula_One_World_Championship", license: "CC BY-SA 4.0 (Wikipedia contributors)", source: "wikipedia", excerpt: "…" },
            ],
            charts: [{ type: "line", title: "Finishing positions 2024", x_label: "Round", y_label: "Position",
              series: [{ name: "NOR", points: [[1, 6], [2, 8], [3, 2]] }, { name: "PIA", points: [[1, 8], [2, 4], [3, 4]] }] }],
            tools_used: ["search_knowledge", "query_stats", "make_chart"],
            provider: "fake", model: "fake",
          }),
        }),
      );
      await page.goto("/chat");
      await expect(page.getByText(/free AI providers/)).toBeVisible();
      await page.getByRole("button", { name: "What happens when the safety car comes out?" }).click();
      const log = page.getByRole("log");
      await expect(log.getByText("safety car", { exact: true })).toBeVisible();
      await expect(log.getByRole("link", { name: "Source 1" })).toHaveAttribute("href", /-src-1$/);
      await expect(log.getByText("CC BY-SA 4.0 (Wikipedia contributors)")).toBeVisible();
      await expect(log.locator("figure .recharts-line")).toHaveCount(2);
      await expect(log.getByText(/looked up stats/)).toBeVisible();
      await noHorizontalOverflow(page);
      await shot(page, "chat", scheme);
      expect(errors).toEqual([]);
    });

    // Why: rate limits are part of demo mode; the user must see why and when to retry.
    test(`chat explains a rate limit (${scheme})`, async ({ page }) => {
      await page.route(API_CHAT, (route) =>
        route.fulfill({ status: 429, contentType: "application/json", headers: { "Retry-After": "120" },
          body: JSON.stringify({ detail: "you have used today's 30 questions; sign in for more; it resets at midnight UTC" }) }),
      );
      await page.goto("/chat");
      await page.getByLabel("Your question").fill("Who won Monza 2024?");
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "sign in for more" })).toBeVisible();
      await expect(page.getByLabel("Your question")).toHaveValue("Who won Monza 2024?"); // kept to retry
    });

    // Why: demo mode: guests use every feature; saving is the only thing that asks to sign in.
    test(`guests are invited to sign in to save (${scheme})`, async ({ page }) => {
      const errors = watchErrors(page);
      await page.goto("/races/2024/16/forecast");
      const save = page.getByRole("link", { name: "Sign in to save" });
      await expect(save).toBeVisible();
      await expect(save).toHaveAttribute("href", /^\/login\?next=%2Fraces%2F2024%2F16%2Fforecast/);
      await save.click();
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
      await expect(page.getByLabel("Email")).toBeVisible();
      await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible(); // header
      await noHorizontalOverflow(page);
      await shot(page, "login", scheme);
      expect(errors).toEqual([]);
    });

    // Why: the speed-colored track map is the third hero chart (hand-rolled SVG).
    test(`track map showcase draws colored segments (${scheme})`, async ({ page }) => {
      test.skip(!fixture("events_202508.json"), "Monaco 2025 not ingested/recorded yet");
      const errors = watchErrors(page);
      await page.goto("/races/2025/8/track");
      const map = page.getByRole("img", { name: /Track map of/ });
      await expect(map).toBeVisible();
      expect(await map.locator("line").count()).toBeGreaterThan(250);
      await noHorizontalOverflow(page);
      await shot(page, "track", scheme);
      expect(errors).toEqual([]);
    });
  });
}
