/** @jest-environment node */
import { CLIENT_IP_SECRET_MIN_LENGTH } from "../client-ip-signature";
import { env, publicRuntimeConfig } from "../env";

const KEY = "k".repeat(CLIENT_IP_SECRET_MIN_LENGTH);
const NAMES = [
  "API_BASE_URL",
  "API_PUBLIC_BASE_URL",
  "PLATFORM_DOMAIN",
  "DEFAULT_LOCALE",
  "NUM_PROXIES",
  "DASHBOARD_CLIENT_IP_SECRETS",
  "NEXT_RUNTIME",
] as const;
type EnvName = (typeof NAMES)[number];
const ORIGINAL = new Map(NAMES.map((name) => [name, process.env[name]]));

function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

afterEach(() => {
  for (const [name, value] of ORIGINAL) setEnv(name, value);
  jest.resetModules();
});

describe("env", () => {
  it("parses the runtime config", () => {
    expect(env.API_BASE_URL).toBe("https://api.test.invalid/api/v1");
    expect(env.PLATFORM_DOMAIN).toBe("schoolhub.test");
    expect(env.DEFAULT_LOCALE).toBe("en");
    expect(env.NUM_PROXIES).toBe(0);
    expect(env.DASHBOARD_CLIENT_IP_SECRETS).toEqual([]);
  });

  it("parses the signing keys as a newest-first list", async () => {
    const newest = "n".repeat(CLIENT_IP_SECRET_MIN_LENGTH);
    process.env.NUM_PROXIES = "2";
    process.env.DASHBOARD_CLIENT_IP_SECRETS = `${newest}, ${KEY}`;
    jest.resetModules();

    const { env: fresh } = await import("../env");

    expect(fresh.NUM_PROXIES).toBe(2);
    expect(fresh.DASHBOARD_CLIENT_IP_SECRETS).toEqual([newest, KEY]);
  });

  it.each<[string, Partial<Record<EnvName, string | undefined>>]>([
    ["API_BASE_URL is missing", { API_BASE_URL: undefined }],
    ["API_BASE_URL is not a URL", { API_BASE_URL: "not-a-url" }],
    ["PLATFORM_DOMAIN is missing", { PLATFORM_DOMAIN: undefined }],
    ["DEFAULT_LOCALE is unsupported", { DEFAULT_LOCALE: "fr" }],
    ["NUM_PROXIES > 0 has no signing keys", { NUM_PROXIES: "2" }],
    ["NUM_PROXIES is negative", { NUM_PROXIES: "-1" }],
    [
      "a signing key is too short",
      { DASHBOARD_CLIENT_IP_SECRETS: "k".repeat(CLIENT_IP_SECRET_MIN_LENGTH - 1) },
    ],
  ])("fails at import when %s", async (_label, overrides) => {
    for (const [name, value] of Object.entries(overrides)) setEnv(name, value);
    jest.resetModules();

    await expect(import("../env")).rejects.toThrow("Invalid dashboard environment configuration");
  });
});

describe("publicRuntimeConfig", () => {
  it("falls back to API_BASE_URL", () => {
    expect(publicRuntimeConfig().apiBaseUrl).toBe("https://api.test.invalid/api/v1");
  });

  it("prefers API_PUBLIC_BASE_URL", async () => {
    process.env.API_PUBLIC_BASE_URL = "https://api.public.example/api/v1";
    jest.resetModules();

    const { publicRuntimeConfig: fresh } = await import("../env");

    expect(fresh().apiBaseUrl).toBe("https://api.public.example/api/v1");
  });

  it("exposes only apiBaseUrl and platformDomain", async () => {
    process.env.NUM_PROXIES = "2";
    process.env.DASHBOARD_CLIENT_IP_SECRETS = KEY;
    jest.resetModules();

    const { publicRuntimeConfig: fresh } = await import("../env");

    expect(Object.keys(fresh()).sort()).toEqual(["apiBaseUrl", "platformDomain"]);
    expect(JSON.stringify(fresh())).not.toContain(KEY);
  });
});

describe("instrumentation register()", () => {
  it("throws on invalid env", async () => {
    process.env.API_BASE_URL = "";
    process.env.NEXT_RUNTIME = "nodejs";
    jest.resetModules();

    const { register } = await import("../../instrumentation");

    await expect(register()).rejects.toThrow("Invalid dashboard environment configuration");
  });
});
