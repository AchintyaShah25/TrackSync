import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, apiGet, errorReference } from "@/lib/api/client";

describe("error references (decision 0041)", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Why: the reference shown on an error screen is how a visitor's report is matched to
  // the API's log line (request id) or Vercel's server log (digest).
  it("prefers the API request id, then Next's digest, else nothing", () => {
    expect(errorReference(new ApiError(500, "boom", undefined, "abc123"))).toBe("abc123");
    expect(errorReference(Object.assign(new Error("x"), { digest: "d1g3st" }))).toBe("d1g3st");
    expect(errorReference(new Error("plain"))).toBeUndefined();
    expect(errorReference(undefined)).toBeUndefined();
  });

  // Why: the id must survive the trip from the response header into the thrown error.
  it("reads X-Request-ID from failed API responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ detail: "nope", request_id: "r-42" }), {
          status: 404,
          headers: { "content-type": "application/json", "x-request-id": "r-42" },
        }),
      ),
    );
    const err = await apiGet("/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).requestId).toBe("r-42");
    expect((err as ApiError).status).toBe(404);
  });
});
