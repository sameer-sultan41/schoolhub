import "@testing-library/jest-dom";

// Server-side config the renderer reads at module load. Never a real token in tests.
process.env.API_BASE_URL ??= "https://api.test.invalid/api/v1";
process.env.WEBSITE_MACHINE_TOKEN ??= "test-machine-token";
process.env.PLATFORM_DOMAIN ??= "schoolhub.test";
process.env.API_PUBLIC_ORIGIN ??= "https://api.schoolhub.test";
process.env.REVALIDATE_WEBHOOK_SECRET ??= "test-webhook-secret";

// jsdom has no Fetch API classes. `@schoolhub/api-client` builds `Headers` for every request, so a
// jsdom test of a component that calls it needs this minimal, case-insensitive stand-in. Node-
// environment tests keep the real class.
if (typeof Headers === "undefined") {
  class HeadersStandIn {
    private readonly map = new Map<string, string>();

    constructor(init?: Record<string, string> | HeadersStandIn) {
      if (init instanceof HeadersStandIn) {
        init.forEach((value, key) => {
          this.set(key, value);
        });
      } else {
        for (const [key, value] of Object.entries(init ?? {})) this.set(key, value);
      }
    }

    set(key: string, value: string) {
      this.map.set(key.toLowerCase(), value);
    }

    get(key: string) {
      return this.map.get(key.toLowerCase()) ?? null;
    }

    has(key: string) {
      return this.map.has(key.toLowerCase());
    }

    forEach(callback: (value: string, key: string) => void) {
      this.map.forEach((value, key) => {
        callback(value, key);
      });
    }
  }
  Object.assign(globalThis, { Headers: HeadersStandIn });
}
