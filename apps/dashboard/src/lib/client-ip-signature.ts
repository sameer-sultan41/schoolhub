// Signs the browser's IP with DASHBOARD_CLIENT_IP_SECRETS: a client-component import must fail the build.
import "server-only";

/** Shortest accepted signing key; the API's `DASHBOARD_CLIENT_IP_SECRET_MIN_LENGTH` matches it. */
export const CLIENT_IP_SECRET_MIN_LENGTH = 32;
