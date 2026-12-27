import { ApiError } from "@schoolhub/api-client";
import { QueryClient, defaultShouldDehydrateQuery } from "@tanstack/react-query";
import { DEFAULT_QUERY_GC_TIME_MS, DEFAULT_QUERY_STALE_TIME_MS } from "@/lib/constants";

/**
 * TanStack Query owns all server state (tech-stack.md §3).
 *
 * Retry policy is deliberate: a 4xx from the API is an answer, not a blip — retrying a 403 or
 * a 422 just delays the error the user needs to see. Only transport failures and 5xx retry.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  if (error instanceof ApiError) return error.isTransient;
  return false;
}

export function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Long enough that a server-rendered payload is not refetched on hydration.
        staleTime: DEFAULT_QUERY_STALE_TIME_MS,
        gcTime: DEFAULT_QUERY_GC_TIME_MS,
        retry: shouldRetry,
        refetchOnWindowFocus: false,
        throwOnError: false,
      },
      mutations: {
        // Never auto-retry a mutation: money and side-effecting endpoints are
        // idempotency-keyed server-side, and a blind retry can double-submit the rest.
        retry: false,
      },
      dehydrate: {
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) || query.state.status === "pending",
      },
    },
  });
}

let browserQueryClient: QueryClient | undefined;

/**
 * One client per request on the server, one shared client in the browser — the standard
 * App Router pattern. A module-level singleton on the server would leak one tenant's data
 * into another tenant's request.
 */
export function getQueryClient(): QueryClient {
  if (typeof window === "undefined") return makeQueryClient();
  browserQueryClient ??= makeQueryClient();
  return browserQueryClient;
}

/**
 * Query-key factory. Keys start with the module so a mutation can invalidate a whole
 * module's cache without knowing every screen that reads it.
 */
export const queryKeys = {
  session: () => ["session"] as const,
  /** The school profile and configuration (`/school-settings`), one entry per tenant session. */
  schoolSettings: () => ["school-settings"] as const,
  /** The school's setup checklist (`/onboarding`); every write in the wizard refreshes it. */
  onboarding: () => ["onboarding"] as const,
  currentUser: () => ["dashboard", "current-user"] as const,
  /** The home page's headline counts, apart for viewers with and without the student count. */
  dashboardOverview: (includeStudents: boolean) =>
    ["dashboard", "overview", { includeStudents }] as const,
  /** The home screen's read of `/timetables/my` for one date; with no date, every date's
   * entry (a timetable publish refreshes them all). */
  myTimetable: (date?: string, studentId?: string) =>
    [
      "dashboard",
      "my-timetable",
      ...(date === undefined ? [] : [date]),
      ...(studentId === undefined ? [] : [{ studentId }]),
    ] as const,
  module: (module: string) => [module] as const,
  list: (module: string, resource: string, params?: Record<string, unknown>) =>
    [module, resource, "list", params ?? {}] as const,
  detail: (module: string, resource: string, id: string) =>
    [module, resource, "detail", id] as const,
  /** What is unfinished before a year-end step on record `id` (a session or a promotion batch). */
  yearEndReadiness: (module: string, id: string) => [module, "year-end-readiness", id] as const,
  /** One watch of a background job (`use-job-polling.ts`) — its own entry per watch, so
   * a resumed or re-opened watch never reads a previous watch's cached poll error. */
  jobWatch: (module: string, jobId: string, watch: number) =>
    [module, "jobs", "detail", jobId, watch] as const,
};
