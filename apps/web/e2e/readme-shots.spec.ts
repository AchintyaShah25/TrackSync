import { expect, test, type Page } from "@playwright/test";

/**
 * README screenshots (decision 0044), instead of a recorded demo GIF. Runs only with
 * README_SHOTS=1 (`make screenshots`), on the fixture build like the rest of e2e, and
 * writes light-theme PNGs to docs/images/. Not part of the normal test run.
 */
const OUT = "../../docs/images";

test.skip(!process.env.README_SHOTS, "set README_SHOTS=1 (make screenshots)");
test.use({ colorScheme: "light", viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });

async function shoot(page: Page, name: string, figure: string) {
  const target = page.locator(figure).first();
  await expect(target).toBeVisible();
  await page.mouse.move(0, 0); // no hover tooltips in the picture
  await page.waitForTimeout(800); // let Recharts finish its entry animation
  // The page's main column from its top to just below the chart: header context plus chart.
  const main = await page.locator("main").boundingBox();
  const box = await target.boundingBox();
  if (!main || !box) throw new Error(`no box for ${name}`);
  const height = Math.min(box.y + box.height + 24 - main.y, 1400);
  await page.setViewportSize({ width: 1280, height: Math.ceil(main.y + height + 8) });
  await page.screenshot({ path: `${OUT}/${name}.png`, clip: { x: main.x, y: main.y, width: main.width, height } });
}

test.describe("README screenshots", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "desktop only"));

  test("telemetry", async ({ page }) => {
    await page.goto("/races/2024/16/telemetry?session=Q&drivers=VER,NOR");
    await shoot(page, "telemetry", "figure[aria-label^='Telemetry comparison']");
  });

  test("strategy", async ({ page }) => {
    await page.goto("/races/2024/21/strategy");
    await shoot(page, "strategy", "figure[aria-label^='Tire strategy']");
  });

  test("forecast", async ({ page }) => {
    await page.goto("/races/2024/16/forecast");
    await shoot(page, "forecast", "figure[aria-label^='Strategy forecast for Oscar Piastri']");
  });

  test("chat", async ({ page }) => {
    // The API is a dead port in e2e; the answer is mocked at the browser (decision 0033).
    await page.route(
      (url) => url.port === "9" && url.pathname === "/chat",
      (route) =>
        route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            // Real 2024 figures from our data (head to head 16-8, standings, cumulative points
            // including sprints), so the screenshot shows true numbers.
            answer:
              "**Lando Norris** finished ahead of Oscar Piastri in **16** of the 24 races of 2024.\n\n- Norris: 4 wins, 374 points\n- Piastri: 2 wins, 292 points",
            sources: [],
            charts: [
              {
                type: "line",
                title: "Championship points, 2024",
                x_label: "Round",
                y_label: "Points",
                series: [
                  { name: "NOR", points: [[1, 8], [2, 12], [3, 27], [4, 37], [5, 58], [6, 83], [7, 101], [8, 113], [9, 131], [10, 150], [11, 156], [12, 171], [13, 189], [14, 199], [15, 225], [16, 241], [17, 254], [18, 279], [19, 297], [20, 315], [21, 331], [22, 340], [23, 349], [24, 374]] },
                  { name: "PIA", points: [[1, 4], [2, 16], [3, 28], [4, 32], [5, 38], [6, 41], [7, 53], [8, 71], [9, 81], [10, 87], [11, 112], [12, 124], [13, 149], [14, 167], [15, 179], [16, 197], [17, 222], [18, 237], [19, 247], [20, 251], [21, 262], [22, 268], [23, 291], [24, 292]] },
                ],
              },
            ],
            tools_used: ["query_stats", "make_chart"],
            provider: "fake",
            model: "fake",
          }),
        }),
    );
    await page.goto("/chat");
    await page.getByLabel("Your question").fill("How did Norris and Piastri compare in 2024?");
    await page.getByRole("button", { name: "Send" }).click();
    await shoot(page, "chat", "[role=log] figure");
  });
});
