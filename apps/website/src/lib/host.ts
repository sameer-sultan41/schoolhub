import type { ResolvedTenantHost } from "@schoolhub/types";
import {
  HOSTNAME_PATTERN,
  PORT_SUFFIX_PATTERN,
  QUERY_OR_FRAGMENT_PATTERN,
  TRAILING_DOT_PATTERN,
} from "./regex";

/**
 * Pure Host-header parsing, shared by the proxy (edge runtime) and the server
 * components. No I/O, no env access — so it is trivially testable and safe at the edge.
 *
 * Tenant resolution is the security boundary of this app (website-builder.md §1): the
 * tenant comes from the Host header and nowhere else — never a query param, never a cookie.
 */

/** Lowercase, strip the port, strip a trailing dot. */
export function normalizeHost(rawHost: string | null | undefined): string | null {
  if (!rawHost) return null;
  const host = rawHost.trim().toLowerCase().split(",")[0]?.trim();
  if (!host) return null;
  const withoutPort = host.replace(PORT_SUFFIX_PATTERN, "").replace(TRAILING_DOT_PATTERN, "");
  // Reject anything that is not a plausible hostname before it reaches an API URL.
  if (!HOSTNAME_PATTERN.test(withoutPort)) return null;
  return withoutPort;
}

/**
 * Subdomain labels that can never belong to a tenant.
 *
 * The single canonical list — `lib/env.ts` re-exports this as `RESERVED_SUBDOMAINS` rather
 * than keeping its own copy, after the two drifted into an identical-but-separately-maintained
 * pair of Sets with different names.
 */
export const RESERVED_LABELS = new Set([
  "www",
  "api",
  "app",
  "admin",
  "dashboard",
  "static",
  "cdn",
  "mail",
  "status",
  // The custom-domain CNAME target (`WEBSITE_CNAME_TARGET`), already served by the wildcard record.
  "sites",
]);

/**
 * Classify a host as a platform wildcard subdomain or a custom domain.
 *
 * `cityschool.schoolhub.pk`  → `{ kind: "subdomain", slug: "cityschool" }`
 * `www.cityschool.edu.pk`    → `{ kind: "custom-domain" }`
 * `schoolhub.pk` / `www.…`   → `null` (the platform's own landing page, not a tenant)
 */
export function parseHost(
  rawHost: string | null | undefined,
  platformDomain: string,
): ResolvedTenantHost | null {
  const host = normalizeHost(rawHost);
  if (!host) return null;

  const apex = platformDomain.trim().toLowerCase();

  if (host === apex) return null;

  if (host.endsWith(`.${apex}`)) {
    const label = host.slice(0, -(apex.length + 1));
    // Only a single label is a tenant slug; deeper nesting is not a tenant site.
    if (label.length === 0 || label.includes(".")) return null;
    if (RESERVED_LABELS.has(label)) return null;
    return { kind: "subdomain", host, slug: label };
  }

  // Anything else is a candidate custom domain — the API decides whether it is verified.
  return { kind: "custom-domain", host };
}

/** Header the proxy sets after resolving the host; client-supplied copies are stripped. */
export const TENANT_HOST_HEADER = "x-schoolhub-host";
export const TENANT_SLUG_HEADER = "x-schoolhub-tenant-slug";
export const TENANT_KIND_HEADER = "x-schoolhub-host-kind";
/** The request's path and query, so the root layout can redirect (308) to a custom domain keeping them. */
export const TENANT_PATH_HEADER = "x-schoolhub-path";

/**
 * Routes that must reach their handler on any host, the apex and `localhost` included: the API's
 * revalidation webhook posts to the platform apex through the public edge, preview links are
 * validated by their handler, not by the host (website-cms plan, decisions 8 and 9), and the
 * load balancer's health check must never be rewritten to the landing page.
 */
export const HOST_INDEPENDENT_PATHS: ReadonlySet<string> = new Set([
  "/api/revalidate",
  "/api/preview",
  "/api/health",
]);

/**
 * Admissions pages a school serves on its platform subdomain even when it has a custom domain
 * (admissions D2b): the one Turnstile widget is registered for the platform apex, so the apply
 * and tracking forms work only on `<slug>.<PLATFORM_DOMAIN>`. Such paths are never redirected
 * to the custom domain, and a custom-domain page links here instead of rendering the form.
 */
export const PLATFORM_ONLY_PATH = "/admissions";

/** Whether `path` (with any query or fragment) is `PLATFORM_ONLY_PATH` or below it. */
export function isPlatformOnlyPath(path: string): boolean {
  const pathname = path.split(QUERY_OR_FRAGMENT_PATTERN)[0] ?? "";
  return pathname === PLATFORM_ONLY_PATH || pathname.startsWith(`${PLATFORM_ONLY_PATH}/`);
}

/** The school's platform-subdomain URL for `path` (a `/`-rooted path). */
export function platformSiteUrl(slug: string, platformDomain: string, path: string): string {
  return `https://${slug}.${platformDomain.trim().toLowerCase()}${path}`;
}

/** Whether the request came in on the school's own custom domain rather than the platform's. */
export function isCustomDomainHost(customDomain: string | null, host: string): boolean {
  return customDomain !== null && customDomain.toLowerCase() === host.toLowerCase();
}
