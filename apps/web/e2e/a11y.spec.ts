import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { SHOWCASE, showcaseHref } from "../lib/showcase";
import { CLOSED_AT, CLOSED_VERDICT, mockVerdict, OPEN_AT, OPEN_VERDICT } from "./verdictMocks";

/**
 * Accessibility checks with axe-core (decision 0042): every public page, light and dark,
 * against WCAG 2.1 A/AA rules. Serious and critical violations fail the run; minor and
 * moderate ones are printed so they can be fixed without blocking.
 */
const PAGES: [string, string][] = [
  ["landing", "/"],
  ["season", "/seasons/2025"],
  ["older season", "/seasons/2008"],
  ["race", "/races/2024/16"],
  ["replay", "/races/2024/16/replay"],
  ...SHOWCASE.map((e): [string, string] => [`showcase ${e.view} ${e.season}/${e.round}`, showcaseHref(e)]),
  ["latest race strategy", "/races/2026/20/strategy?session=R"], // derived card; fixture data
  ["chat", "/chat"],
  ["predict", "/predict"],
  ["play", "/play"],
  ["game", "/play/monza"],
  ["hall of fame", "/play/hall-of-fame"],
  ["how it's built", "/how-its-built"],
  ["login", "/login"],
];

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  for (const v of results.violations.filter((x) => !blocking.includes(x))) {
    console.log(`[axe ${v.impact}] ${v.id}: ${v.help} (${v.nodes.length})`);
  }
  return blocking.map((v) => ({
    rule: v.id,
    impact: v.impact,
    help: v.help,
    // For contrast, the colours and ratio say which token to fix.
    nodes: v.nodes.slice(0, 6).map((n) => {
      const d = n.any[0]?.data as { fgColor?: string; bgColor?: string; contrastRatio?: number } | undefined;
      const colors = d?.fgColor ? ` ${d.fgColor} on ${d.bgColor} = ${d.contrastRatio}` : "";
      return `${n.target.join(" ")}${colors}`;
    }),
  }));
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`a11y ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    for (const [name, path] of PAGES) {
      // Why: keyboard and screen-reader users, and contrast in both themes, are part of
      // "polished"; axe catches missing names, labels and low contrast automatically.
      test(`${name} has no serious accessibility violations (${scheme})`, async ({ page }) => {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        expect(await axe(page)).toEqual([]);
      });
    }

    // Why: the fan verdict cards (decision 0055) only appear around a race, so the page list
    // above never sees them; the open and closed states are checked with a mocked API.
    for (const [state, verdict, at] of [
      ["open", OPEN_VERDICT, OPEN_AT],
      ["closed", CLOSED_VERDICT, CLOSED_AT],
    ] as const) {
      test(`fan verdict ${state} has no serious accessibility violations (${scheme})`, async ({ page }) => {
        await mockVerdict(page, verdict, at);
        await page.goto("/races/2024/16");
        await page.locator("section[aria-labelledby=fan-verdict] .rounded-lg").first().waitFor();
        expect(await axe(page)).toEqual([]);
      });
    }
  });
}

// Why: keyboard users must be able to skip the header and drive every control; radio
// groups follow the WAI-ARIA pattern (one Tab stop, arrows move and select).
test("keyboard: skip link, segmented control and compound picker", async ({ page }) => {
  await page.goto("/races/2024/16/forecast");
  await page.waitForLoadState("networkidle");

  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main")).toBeFocused();

  const sc = page.getByRole("radiogroup", { name: "Safety cars" });
  const asRaced = sc.getByRole("radio", { name: "As raced" });
  await expect(asRaced).toHaveAttribute("aria-checked", "true");
  await expect(sc.getByRole("radio", { name: "Random" })).toHaveAttribute("tabindex", "-1");
  await asRaced.focus();
  await page.keyboard.press("ArrowLeft");
  const random = sc.getByRole("radio", { name: "Random" });
  await expect(random).toBeFocused();
  await expect(random).toHaveAttribute("aria-checked", "true");

  const compounds = page.getByRole("radiogroup", { name: "Strategy A, stint 1 compound" });
  const checked = compounds.locator('[aria-checked="true"]');
  await checked.focus();
  await page.keyboard.press("End");
  await expect(compounds.getByRole("radio", { name: "Hard" })).toBeFocused();
  await expect(compounds.getByRole("radio", { name: "Hard" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Home");
  await expect(compounds.getByRole("radio", { name: "Soft" })).toHaveAttribute("aria-checked", "true");
});
