import { headers } from "next/headers";
import type * as ReactModule from "react";
import { makePage, makeSection, makeTenant } from "@/test-utils";
import { readJson } from "../api";
import { getPreviewToken } from "../preview";
import { TENANT_HOST_HEADER, TENANT_KIND_HEADER, TENANT_PATH_HEADER } from "../host";
import {
  canonicalOrigin,
  classifyTenant,
  customDomainRedirectTarget,
  getRequestHost,
  resolveTenant,
  type TenantResolution,
} from "../tenant";

// react's cache() memoizes per-request; outside of an actual render it would otherwise
// share results across these tests in a way that has nothing to do with what each one
// sets up.
jest.mock("react", () => ({
  ...jest.requireActual<typeof ReactModule>("react"),
  cache: (fn: unknown) => fn,
}));

jest.mock("next/headers", () => ({ headers: jest.fn() }));
jest.mock("../api", () => ({
  readJson: jest.fn(),
  hostTag: (host: string) => `tenant-host:${host}`,
  tenantTag: (id: string) => `tenant:${id}`,
  pageTag: (id: string, slug: string) => `page:${id}:${slug}`,
  ContentFetchError: class extends Error {},
}));
jest.mock("../preview", () => ({ getPreviewToken: jest.fn() }));

const mockHeaders = headers as jest.MockedFunction<typeof headers>;
const mockReadJson = readJson as jest.MockedFunction<typeof readJson>;
const mockGetPreviewToken = getPreviewToken as jest.MockedFunction<typeof getPreviewToken>;

const HOST = "cityschool.schoolhub.pk";

function mockRequestHeaders(values: Record<string, string>) {
  mockHeaders.mockResolvedValue({
    get: (name: string) => values[name] ?? null,
  } as Awaited<ReturnType<typeof headers>>);
}

function mockHost(host: string | null) {
  mockRequestHeaders(host ? { [TENANT_HOST_HEADER]: host } : {});
}

beforeEach(() => {
  mockReadJson.mockReset();
});

describe("getRequestHost", () => {
  it("reads the proxy-resolved host header", async () => {
    mockHost(HOST);
    await expect(getRequestHost()).resolves.toBe(HOST);
  });

  it("is null when the proxy set no host", async () => {
    mockHost(null);
    await expect(getRequestHost()).resolves.toBeNull();
  });
});

describe("classifyTenant", () => {
  it.each([
    ["trial", "live", "active"],
    ["active", "live", "active"],
    ["past_due", "live", "active"],
    ["suspended", "live", "unavailable"],
    ["active", "maintenance", "unavailable"],
    ["active", "unpublished", "unavailable"],
    ["deprovisioned", "live", "unknown"],
    ["provisioning", "unpublished", "unknown"],
  ] as const)("status %s with a %s site is %s", (status, websiteStatus, expected) => {
    expect(classifyTenant(makeTenant({ status, website_status: websiteStatus }))).toBe(expected);
  });

  it("renders a site that is not live under a preview", () => {
    const tenant = makeTenant({ website_status: "unpublished" });
    expect(classifyTenant(tenant, { draft: true })).toBe("active");
    expect(classifyTenant(makeTenant({ website_status: "maintenance" }), { draft: true })).toBe(
      "active",
    );
  });

  it("fails closed on a status this build does not know", () => {
    type Tenant = ReturnType<typeof makeTenant>;
    const futureStatus = "archived" as Tenant["status"];
    const futureSite = "scheduled" as Tenant["website_status"];
    expect(classifyTenant(makeTenant({ status: futureStatus }))).toBe("unknown");
    expect(classifyTenant(makeTenant({ website_status: futureSite }))).toBe("unknown");
  });

  it("never renders a suspended school, even under a preview", () => {
    expect(classifyTenant(makeTenant({ status: "suspended" }), { draft: true })).toBe(
      "unavailable",
    );
  });
});

describe("resolveTenant", () => {
  beforeEach(() => mockGetPreviewToken.mockReset().mockResolvedValue(null));

  it("is unknown when there is no request host", async () => {
    mockHost(null);
    await expect(resolveTenant()).resolves.toEqual({ status: "unknown" });
    expect(mockReadJson).not.toHaveBeenCalled();
  });

  it("asks the API by host, tagged for host-scoped revalidation", async () => {
    mockHost(HOST);
    mockReadJson.mockResolvedValue(null);
    await resolveTenant();
    expect(mockReadJson).toHaveBeenCalledWith("/public/tenants/by-host", {
      host: HOST,
      revalidate: 300,
      tags: [`tenant-host:${HOST}`],
    });
  });

  it("is unknown when the host matches no tenant", async () => {
    mockHost("nobody.schoolhub.pk");
    mockReadJson.mockResolvedValue(null);
    await expect(resolveTenant()).resolves.toEqual({ status: "unknown" });
  });

  it("is active for a live school, carrying the host", async () => {
    mockHost(HOST);
    const tenant = makeTenant();
    mockReadJson.mockResolvedValue(tenant);
    await expect(resolveTenant()).resolves.toEqual({ status: "active", tenant, host: HOST });
  });

  it.each([
    ["suspended", "live"],
    ["active", "maintenance"],
    ["active", "unpublished"],
  ] as const)("is unavailable for a %s school with a %s site", async (status, websiteStatus) => {
    mockHost(HOST);
    const tenant = makeTenant({ status, website_status: websiteStatus });
    mockReadJson.mockResolvedValue(tenant);
    await expect(resolveTenant()).resolves.toEqual({ status: "unavailable", tenant, host: HOST });
  });

  it.each(["maintenance", "unpublished"] as const)(
    "renders a %s site under a validated preview token",
    async (websiteStatus) => {
      mockHost(HOST);
      mockGetPreviewToken.mockResolvedValue("tok-1");
      const tenant = makeTenant({ website_status: websiteStatus });
      mockReadJson.mockResolvedValue(tenant);
      await expect(resolveTenant()).resolves.toEqual({ status: "active", tenant, host: HOST });
    },
  );

  it("never renders a suspended school under a preview token", async () => {
    mockHost(HOST);
    mockGetPreviewToken.mockResolvedValue("tok-1");
    const tenant = makeTenant({ status: "suspended" });
    mockReadJson.mockResolvedValue(tenant);
    await expect(resolveTenant()).resolves.toEqual({ status: "unavailable", tenant, host: HOST });
  });

  it.each(["deprovisioned", "provisioning"] as const)(
    "is unknown for a %s school",
    async (status) => {
      mockHost(HOST);
      mockReadJson.mockResolvedValue(makeTenant({ status }));
      await expect(resolveTenant()).resolves.toEqual({ status: "unknown" });
    },
  );
});

describe("customDomainRedirectTarget", () => {
  function active(
    customDomain: string | null,
    host = HOST,
    enabledModules = ["module.admissions"],
  ): TenantResolution {
    return {
      status: "active",
      tenant: makeTenant({ custom_domain: customDomain, enabled_modules: enabledModules }),
      host,
    };
  }

  it("redirects a subdomain request to the primary custom domain, keeping path and query", async () => {
    mockRequestHeaders({ [TENANT_KIND_HEADER]: "subdomain", [TENANT_PATH_HEADER]: "/about?x=1" });
    await expect(customDomainRedirectTarget(active("www.cityschool.edu.pk"))).resolves.toBe(
      "https://www.cityschool.edu.pk/about?x=1",
    );
  });

  it("keeps a protocol-relative-looking path on the school's own domain", async () => {
    mockRequestHeaders({
      [TENANT_KIND_HEADER]: "subdomain",
      [TENANT_PATH_HEADER]: "//evil.test/x",
    });
    await expect(customDomainRedirectTarget(active("www.cityschool.edu.pk"))).resolves.toBe(
      "https://www.cityschool.edu.pk//evil.test/x",
    );
  });

  it("falls back to the root when the proxy sent no path", async () => {
    mockRequestHeaders({ [TENANT_KIND_HEADER]: "subdomain" });
    await expect(customDomainRedirectTarget(active("www.cityschool.edu.pk"))).resolves.toBe(
      "https://www.cityschool.edu.pk/",
    );
  });

  it("roots a path that lacks its leading slash", async () => {
    mockRequestHeaders({ [TENANT_KIND_HEADER]: "subdomain", [TENANT_PATH_HEADER]: "about" });
    await expect(customDomainRedirectTarget(active("www.cityschool.edu.pk"))).resolves.toBe(
      "https://www.cityschool.edu.pk/about",
    );
  });

  it("never redirects the tracking page: it works only on the platform subdomain", async () => {
    mockRequestHeaders({
      [TENANT_KIND_HEADER]: "subdomain",
      [TENANT_PATH_HEADER]: "/admissions/track",
    });
    await expect(customDomainRedirectTarget(active("www.cityschool.edu.pk"))).resolves.toBeNull();
  });

  describe("a page that hosts an admissions form (D2b)", () => {
    function pageWith(type: string, props: Record<string, unknown> = {}, path = "/apply") {
      mockReadJson.mockResolvedValue(
        makePage({
          slug: path.slice(1),
          path,
          sections: [makeSection(props, { type: type as "hero" })],
        }),
      );
    }

    it("is not redirected, whatever the school named it", async () => {
      pageWith("application_form");
      mockRequestHeaders({ [TENANT_KIND_HEADER]: "subdomain", [TENANT_PATH_HEADER]: "/apply?x=1" });

      await expect(customDomainRedirectTarget(active("www.cityschool.edu.pk"))).resolves.toBeNull();
      expect(mockReadJson).toHaveBeenCalledWith(
        "/public/pages",
        expect.objectContaining({ query: { slug: "apply" } }),
      );
    });

    it("is not redirected when it holds the admission enquiry form", async () => {
      pageWith("contact_form", { form: "admission_enquiry" }, "/enquire");
      mockRequestHeaders({ [TENANT_KIND_HEADER]: "subdomain", [TENANT_PATH_HEADER]: "/enquire" });

      await expect(customDomainRedirectTarget(active("www.cityschool.edu.pk"))).resolves.toBeNull();
    });

    it("is redirected when admissions is off, even on a page that still holds the form", async () => {
      pageWith("application_form");
      mockRequestHeaders({ [TENANT_KIND_HEADER]: "subdomain", [TENANT_PATH_HEADER]: "/apply" });

      await expect(
        customDomainRedirectTarget(active("www.cityschool.edu.pk", HOST, [])),
      ).resolves.toBe("https://www.cityschool.edu.pk/apply");
    });

    it("is redirected when it holds only the plain contact form", async () => {
      pageWith("contact_form", { form: "contact" }, "/contact");
      mockRequestHeaders({ [TENANT_KIND_HEADER]: "subdomain", [TENANT_PATH_HEADER]: "/contact" });

      await expect(customDomainRedirectTarget(active("www.cityschool.edu.pk"))).resolves.toBe(
        "https://www.cityschool.edu.pk/contact",
      );
    });

    it("is redirected at /admissions when that page holds no admissions form", async () => {
      pageWith("rich_text", {}, "/admissions");
      mockRequestHeaders({
        [TENANT_KIND_HEADER]: "subdomain",
        [TENANT_PATH_HEADER]: "/admissions",
      });

      await expect(customDomainRedirectTarget(active("www.cityschool.edu.pk"))).resolves.toBe(
        "https://www.cityschool.edu.pk/admissions",
      );
    });

    it("is redirected when the page cannot be read", async () => {
      mockReadJson.mockRejectedValue(new Error("api down"));
      mockRequestHeaders({ [TENANT_KIND_HEADER]: "subdomain", [TENANT_PATH_HEADER]: "/apply" });

      await expect(customDomainRedirectTarget(active("www.cityschool.edu.pk"))).resolves.toBe(
        "https://www.cityschool.edu.pk/apply",
      );
    });
  });

  it("does not redirect a request already on a custom domain", async () => {
    mockRequestHeaders({ [TENANT_KIND_HEADER]: "custom-domain", [TENANT_PATH_HEADER]: "/" });
    await expect(
      customDomainRedirectTarget(active("www.cityschool.edu.pk", "cityschool.edu.pk")),
    ).resolves.toBeNull();
  });

  it("does not redirect to the host the request is already on", async () => {
    mockRequestHeaders({ [TENANT_KIND_HEADER]: "subdomain", [TENANT_PATH_HEADER]: "/" });
    await expect(customDomainRedirectTarget(active(HOST))).resolves.toBeNull();
  });

  it("does not redirect a school without a custom domain", async () => {
    mockRequestHeaders({ [TENANT_KIND_HEADER]: "subdomain", [TENANT_PATH_HEADER]: "/" });
    await expect(customDomainRedirectTarget(active(null))).resolves.toBeNull();
  });

  it("does not redirect an unknown or unavailable site", async () => {
    await expect(customDomainRedirectTarget({ status: "unknown" })).resolves.toBeNull();
    await expect(
      customDomainRedirectTarget({
        status: "unavailable",
        tenant: makeTenant({ custom_domain: "www.cityschool.edu.pk" }),
        host: HOST,
      }),
    ).resolves.toBeNull();
  });
});

describe("canonicalOrigin", () => {
  it("prefers the tenant's verified custom domain", () => {
    const tenant = makeTenant({ custom_domain: "www.cityschool.edu.pk" });
    expect(canonicalOrigin(tenant, HOST)).toBe("https://www.cityschool.edu.pk");
  });

  it("falls back to the platform subdomain with no custom domain", () => {
    expect(canonicalOrigin(makeTenant({ custom_domain: null }), HOST)).toBe(`https://${HOST}`);
  });
});
