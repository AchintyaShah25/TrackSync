// Tiny typed fetch wrapper used by both server components (build time) and the browser.

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(
  /\/$/,
  "",
);

/** Server-side fetches may use a private URL (e.g. http://api:8000 inside compose). */
function baseUrl(): string {
  if (typeof window === "undefined" && process.env.INTERNAL_API_URL) {
    return process.env.INTERNAL_API_URL.replace(/\/$/, "");
  }
  return API_URL;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Seconds from a 429's Retry-After header. */
    public retryAfter?: number,
    /** The API's X-Request-ID: matches the log line on Render (decision 0041). */
    public requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** A short id to show with an error: the API request id, or Next's server error digest. */
export function errorReference(error: unknown): string | undefined {
  if (error instanceof ApiError && error.requestId) return error.requestId;
  if (error && typeof error === "object" && "digest" in error && typeof error.digest === "string") {
    return error.digest;
  }
  return undefined;
}

function retryAfter(res: Response): number | undefined {
  const v = Number(res.headers.get("retry-after"));
  return Number.isFinite(v) && v > 0 ? v : undefined;
}

export interface FetchOptions {
  signal?: AbortSignal;
  /** Build-time fetches retry to give a sleeping free-tier API time to wake. */
  retries?: number;
  timeoutMs?: number;
  /** Bearer token for signed-in routes (/me, /chat). */
  token?: string;
  /** Extra fetch init, e.g. Next's `{ next: { revalidate: 86400 } }` on the server. */
  init?: RequestInit & { next?: { revalidate?: number | false; tags?: string[] } };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function apiGet<T>(path: string, opts: FetchOptions = {}): Promise<T> {
  return apiRequest<T>("GET", path, undefined, opts);
}

/** POST a JSON body. Used by the strategy simulator; same retry/timeout rules as GET. */
export async function apiPost<T>(path: string, body: unknown, opts: FetchOptions = {}): Promise<T> {
  return apiRequest<T>("POST", path, body, opts);
}

export async function apiPut<T>(path: string, body: unknown, opts: FetchOptions = {}): Promise<T> {
  return apiRequest<T>("PUT", path, body, opts);
}

export async function apiDelete(path: string, opts: FetchOptions = {}): Promise<void> {
  await apiRequest<null>("DELETE", path, undefined, opts);
}

async function apiRequest<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body: unknown,
  opts: FetchOptions,
): Promise<T> {
  const { retries = 0, timeoutMs = 20_000 } = opts;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    opts.signal?.addEventListener("abort", onAbort);
    try {
      const res = await fetch(`${baseUrl()}${path}`, {
        ...opts.init,
        method,
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.status === 204) return null as T;
      if (res.ok) return (await res.json()) as T;
      let detail = res.statusText;
      try {
        detail = (await res.json()).detail ?? detail;
      } catch {
        /* non-JSON error body */
      }
      // 4xx are final; FastAPI validation errors arrive as a list of messages.
      const message = Array.isArray(detail)
        ? detail.map((d) => (typeof d === "string" ? d : (d?.msg ?? JSON.stringify(d)))).join("; ")
        : String(detail);
      const requestId = res.headers.get("x-request-id") ?? undefined;
      if (res.status < 500) throw new ApiError(res.status, message, retryAfter(res), requestId);
      lastError = new ApiError(res.status, String(detail), undefined, requestId);
    } catch (err) {
      if (err instanceof ApiError && err.status < 500) throw err;
      if (opts.signal?.aborted) throw err;
      lastError = err;
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    }
    if (attempt < retries) await sleep(Math.min(2000 * 2 ** attempt, 15_000));
  }
  throw lastError instanceof Error ? lastError : new Error("request failed");
}

export const paths = {
  seasons: () => "/seasons",
  events: (year: number) => `/seasons/${year}/events`,
  event: (id: number) => `/events/${id}`,
  results: (id: number, session = "R") => `/events/${id}/results?session=${session}`,
  stints: (id: number, session = "R") => `/events/${id}/stints?session=${session}`,
  lapchart: (id: number, session = "R") => `/events/${id}/lapchart?session=${session}`,
  replay: (id: number) => `/events/${id}/replay`,
  traces: (id: number, drivers: string[], session = "Q") =>
    `/events/${id}/traces?session=${session}&drivers=${drivers.map(encodeURIComponent).join(",")}`,
  standings: (year: number) => `/standings/${year}`,
  predictionsOpen: () => "/predictions/open",
  leaderboard: (season: number) => `/predictions/leaderboard/${season}`,
  player: () => "/me/player",
  myPredictions: (season: number) => `/me/predictions?season=${season}`,
  myPrediction: (eventId: number) => `/me/predictions/${eventId}`,
  gameCircuits: () => "/game/circuits",
  gameTrack: (id: string) => `/game/circuits/${encodeURIComponent(id)}`,
  gameBoards: (id: string) => `/game/circuits/${encodeURIComponent(id)}/boards`,
  hallOfFame: () => "/game/hall-of-fame",
  myLaps: () => "/me/laps",
  teammates: (year: number) => `/seasons/${year}/teammates`,
  verdict: (eventId: number) => `/events/${eventId}/verdict`,
  myVote: (eventId: number) => `/me/votes/${eventId}`,
  openVote: () => "/votes/open",
  seasonRatings: (year: number) => `/seasons/${year}/ratings`,
  circuit: (id: string) => `/circuits/${encodeURIComponent(id)}`,
  simulate: () => "/strategy/simulate",
  chat: () => "/chat",
  preferences: () => "/me/preferences",
  saved: () => "/me/saved",
  savedItem: (id: string) => `/me/saved/${encodeURIComponent(id)}`,
  modelParams: (circuitId: string) => `/strategy/params/${encodeURIComponent(circuitId)}`,
};
