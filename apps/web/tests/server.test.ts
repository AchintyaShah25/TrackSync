import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let failures = 0;

vi.mock("@/lib/api/client", async (orig) => {
  const real = await orig<typeof import("@/lib/api/client")>();
  return {
    ...real,
    apiGet: vi.fn(async (path: string) => {
      calls.push(path);
      if (failures > 0) {
        failures--;
        throw new real.ApiError(429, "Too Many Requests");
      }
      return { ok: true };
    }),
  };
});

const { serverGet, RATE_LIMIT_WAITS_MS } = await import("@/lib/api/server");

describe("server fetches survive a rate-limited build", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  // Why: Render's Cloudflare edge returned 429 to Vercel's build twice on 2026-12-18 and
  // each time one refused request failed the whole deploy.
  it("waits and retries a 429, then succeeds", async () => {
    failures = 2;
    const p = serverGet<{ ok: boolean }>("/seasons");
    await vi.advanceTimersByTimeAsync(RATE_LIMIT_WAITS_MS[0] + RATE_LIMIT_WAITS_MS[1]);
    await expect(p).resolves.toEqual({ ok: true });
    expect(calls).toHaveLength(3);
  });

  // Why: a lasting block must still fail loudly rather than hang the build.
  it("gives up after the last wait", async () => {
    failures = 10;
    const p = serverGet("/seasons");
    const done = expect(p).rejects.toMatchObject({ status: 429 });
    await vi.advanceTimersByTimeAsync(RATE_LIMIT_WAITS_MS.reduce((a, b) => a + b, 0));
    await done;
    expect(calls).toHaveLength(RATE_LIMIT_WAITS_MS.length + 1);
  });
});
