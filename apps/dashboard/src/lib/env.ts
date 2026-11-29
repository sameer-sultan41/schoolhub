// Holds the client-IP signing keys: a client-component import must fail the build.
import "server-only";
import { z } from "zod";

import { CLIENT_IP_SECRET_MIN_LENGTH } from "./client-ip-signature";
import { SUPPORTED_LOCALES } from "./locale";

/**
 * Dashboard server configuration, validated once at module load.
 *
 * Every value is **server-only** and read at runtime, never given the `NEXT_PUBLIC` prefix:
 * Next inlines a prefixed value set at `next build` into server bundles too, freezing one
 * environment's value into the image promoted to the next. The browser gets the two values
 * it needs through `publicRuntimeConfig()` and `RuntimeConfigProvider`, nothing else.
 */
const envSchema = z
  .object({
    /** API root the server relays `/api/auth/*` to, e.g. `https://api.example.com/api/v1`. */
    API_BASE_URL: z.url(),
    /** API root the browser calls; defaults to `API_BASE_URL` when both see the same host. */
    API_PUBLIC_BASE_URL: z.url().optional(),
    /** Apex domain for tenant wildcard subdomains: `<slug>.<platform-domain>`. */
    PLATFORM_DOMAIN: z.string().min(1),
    DEFAULT_LOCALE: z.enum(SUPPORTED_LOCALES).default("en"),
    /** Trusted proxies in front of this server (CloudFront + ALB); same count as the API's. */
    NUM_PROXIES: z.coerce.number().int().min(0).default(0),
    /** Newest-first comma list; the first key signs the forwarded client IP. */
    DASHBOARD_CLIENT_IP_SECRETS: z
      .string()
      .optional()
      .transform((value) =>
        (value ?? "")
          .split(",")
          .map((key) => key.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.string().min(CLIENT_IP_SECRET_MIN_LENGTH))),
  })
  .superRefine((value, ctx) => {
    // Behind proxies the API sees this server's address unless the client IP is signed.
    if (value.NUM_PROXIES > 0 && value.DASHBOARD_CLIENT_IP_SECRETS.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["DASHBOARD_CLIENT_IP_SECRETS"],
        message: "required when NUM_PROXIES is greater than 0",
      });
    }
  });

const parsed = envSchema.safeParse({
  API_BASE_URL: process.env.API_BASE_URL,
  API_PUBLIC_BASE_URL: process.env.API_PUBLIC_BASE_URL || undefined,
  PLATFORM_DOMAIN: process.env.PLATFORM_DOMAIN,
  DEFAULT_LOCALE: process.env.DEFAULT_LOCALE || undefined,
  NUM_PROXIES: process.env.NUM_PROXIES || undefined,
  DASHBOARD_CLIENT_IP_SECRETS: process.env.DASHBOARD_CLIENT_IP_SECRETS,
});

if (!parsed.success) {
  // Fail at boot (instrumentation.ts) rather than with a confusing error on the first request.
  throw new Error(`Invalid dashboard environment configuration:\n${z.prettifyError(parsed.error)}`);
}

export const env = parsed.data;

/** The non-secret values client components need, given to `RuntimeConfigProvider`. */
export interface RuntimeConfig {
  apiBaseUrl: string;
  platformDomain: string;
}

/** The only path from server env to the browser: name each key, never spread `env`. */
export function publicRuntimeConfig(): RuntimeConfig {
  return {
    apiBaseUrl: env.API_PUBLIC_BASE_URL ?? env.API_BASE_URL,
    platformDomain: env.PLATFORM_DOMAIN,
  };
}
