// Signs the browser's IP with DASHBOARD_CLIENT_IP_SECRETS: a client-component import must fail the build.
import "server-only";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";

/** Shortest accepted signing key; the API's `DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH` matches it. */
export const CLIENT_IP_SECRET_MIN_LENGTH = 32;

/** Every header with this prefix is the dashboard's to set; incoming copies are dropped. */
export const CLIENT_IP_HEADER_PREFIX = "x-schoolhub-client-ip";
export const CLIENT_IP_HEADER = CLIENT_IP_HEADER_PREFIX;
export const CLIENT_IP_SIGNATURE_HEADER = `${CLIENT_IP_HEADER_PREFIX}-sig`;

/**
 * The browser's IP, read from `X-Forwarded-For` exactly as the API's `client_ip()` reads it:
 * the entry `numProxies` from the end (the address our outermost proxy saw). `null` when
 * there are no trusted proxies or the entry is not an IP address.
 */
export function clientIpFromForwardedFor(header: string | null, numProxies: number): string | null {
  if (numProxies <= 0 || !header) return null;
  const addresses = header.split(",").map((address) => address.trim());
  // `addresses[-min(n, len)]` in client_ip.py; like Python's [-0], `.at(-0)` is the first entry.
  const candidate = addresses.at(-Math.min(numProxies, addresses.length)) ?? "";
  return isIP(candidate) ? candidate : null;
}

/** The two header values: `<ip>` and `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<ip>">`. */
export function signClientIp(
  ip: string,
  secret: string,
  nowSeconds: number,
): { ip: string; signature: string } {
  const t = Math.floor(nowSeconds);
  const v1 = createHmac("sha256", secret).update(`${t}.${ip}`).digest("hex");
  return { ip, signature: `t=${t},v1=${v1}` };
}
