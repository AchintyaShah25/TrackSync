# 0042: Accessibility: axe-core in e2e on every page; Lighthouse run by hand

- **Status:** Accepted
- **Date:** 2026-12-18
- **Milestone:** 4

## Context
Milestone 4 asks for an accessibility pass (keyboard, contrast, chart text summaries) and
a Lighthouse pass. Charts already had `aria-label`, `figcaption` and screen-reader
summaries, and the layout had a skip link and `:focus-visible` rings. What was missing
was a check that keeps it that way.

## Options considered
1. **Manual only:** keyboard walkthrough and DevTools Lighthouse, recorded by hand. No
   dependency, but nothing stops a later change from regressing.
2. **`@axe-core/playwright` in the e2e suite, plus a one-off Lighthouse run via `npx`:**
   one dev dependency; every public page is checked in CI in both themes.
3. **Lighthouse CI on every push:** a heavier tool. Scores against a fixture build are
   not production scores anyway.

## Decision
Option 2, the owner's choice.
- `e2e/a11y.spec.ts` runs axe (WCAG 2.0/2.1 A and AA) on the landing page, a season
  page, a race page, every showcase view, chat and login (and the "How it's built" page
  once it exists), on desktop and mobile, in light and dark. Serious or critical
  violations fail; lesser ones are printed.
- A keyboard test checks the skip link moves focus to `<main>`, and that radio groups
  follow the WAI-ARIA pattern: one Tab stop, arrow keys move and select, Home and End
  jump to the ends (`components/ui/radio.ts`, used by `Segmented` and the forecast
  compound picker).
- Lighthouse (`npx lighthouse@12`, with Playwright's Chromium) is run by hand against
  production; scores are recorded in the test log and on the "How it's built" page.

## Consequences
- **First run fixes:**
  - axe failed 13 page checks on one cause: the `--color-text-subtle` token had 3.3:1
    contrast in light mode and 4.2:1 in dark, under AA's 4.5:1. It is now `#6e6e69` and
    `#8b8b86`, at least 4.6:1 on every surface and still lighter than "muted".
  - The keyboard test found a real bug: on the showcase forecast, whose default is "As
    raced", choosing "Random" did nothing (mouse or keyboard), because the URL dropped
    the setting and the page fell back to the default.
- **Lighthouse before the fixes** (production, 2026-12-18):
  - Landing page: performance 99 (mobile) and 100 (desktop), accessibility 96, best
    practices 100, SEO 100. The 96 came from the contrast token above.
  - Telemetry showcase: 99/100 performance, 100 for everything else.
  - Not fixed: Lighthouse's "unused JavaScript" note (the sign-in library loads on every
    page). Lazy-loading it is not a cheap win at these scores.
- **Contrast is now fixed in the tokens:** new pages pick it up automatically, and axe
  catches any token that drifts.
