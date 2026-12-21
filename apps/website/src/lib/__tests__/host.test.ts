import {
  isCustomDomainHost,
  isPlatformOnlyPath,
  normalizeHost,
  parseHost,
  platformSiteUrl,
} from "../host";

const PLATFORM = "schoolhub.pk";

describe("normalizeHost", () => {
  it("lowercases and strips the port", () => {
    expect(normalizeHost("CitySchool.SchoolHub.pk:3001")).toBe("cityschool.schoolhub.pk");
  });

  it("rejects empty and malformed hosts", () => {
    expect(normalizeHost(null)).toBeNull();
    expect(normalizeHost("")).toBeNull();
    expect(normalizeHost("evil host/../etc")).toBeNull();
    expect(normalizeHost("http://cityschool.schoolhub.pk")).toBeNull();
  });
});

describe("parseHost", () => {
  it("resolves a wildcard subdomain to a tenant slug", () => {
    expect(parseHost("cityschool.schoolhub.pk", PLATFORM)).toEqual({
      kind: "subdomain",
      host: "cityschool.schoolhub.pk",
      slug: "cityschool",
    });
  });

  it("treats a verified-looking custom domain as a custom domain candidate", () => {
    expect(parseHost("www.cityschool.edu.pk", PLATFORM)).toEqual({
      kind: "custom-domain",
      host: "www.cityschool.edu.pk",
    });
  });

  it("returns null for the platform apex and reserved labels", () => {
    expect(parseHost("schoolhub.pk", PLATFORM)).toBeNull();
    expect(parseHost("www.schoolhub.pk", PLATFORM)).toBeNull();
    expect(parseHost("api.schoolhub.pk", PLATFORM)).toBeNull();
    expect(parseHost("dashboard.schoolhub.pk", PLATFORM)).toBeNull();
  });

  it("never treats the custom-domain CNAME target `sites` as a school", () => {
    // A school with the slug `sites` would otherwise answer on every custom domain's target.
    expect(parseHost("sites.schoolhub.pk", PLATFORM)).toBeNull();
  });

  it("does not treat a nested label as a tenant slug", () => {
    expect(parseHost("a.b.schoolhub.pk", PLATFORM)).toBeNull();
  });

  it("does not let a lookalike domain impersonate the platform", () => {
    // "notschoolhub.pk" must not match the ".schoolhub.pk" suffix rule.
    expect(parseHost("cityschool.notschoolhub.pk", PLATFORM)).toEqual({
      kind: "custom-domain",
      host: "cityschool.notschoolhub.pk",
    });
    expect(parseHost("evilschoolhub.pk", PLATFORM)).toEqual({
      kind: "custom-domain",
      host: "evilschoolhub.pk",
    });
  });
});

describe("platform-only admissions paths (D2b)", () => {
  it("treats /admissions and everything below it as platform-only, query and fragment aside", () => {
    expect(isPlatformOnlyPath("/admissions")).toBe(true);
    expect(isPlatformOnlyPath("/admissions/track#t=abc")).toBe(true);
    expect(isPlatformOnlyPath("/admissions?x=1")).toBe(true);
    expect(isPlatformOnlyPath("/admissions-fees")).toBe(false);
    expect(isPlatformOnlyPath("/about")).toBe(false);
  });

  it("builds the school's platform-subdomain URL", () => {
    expect(platformSiteUrl("cityschool", "SchoolHub.pk ", "/admissions")).toBe(
      "https://cityschool.schoolhub.pk/admissions",
    );
  });

  it("recognises a request on the school's custom domain", () => {
    expect(isCustomDomainHost("www.cityschool.edu.pk", "WWW.cityschool.edu.pk")).toBe(true);
    expect(isCustomDomainHost("www.cityschool.edu.pk", "cityschool.schoolhub.pk")).toBe(false);
    expect(isCustomDomainHost(null, "cityschool.schoolhub.pk")).toBe(false);
  });
});
