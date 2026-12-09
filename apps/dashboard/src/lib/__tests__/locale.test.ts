import { directionFor, isSupportedLocale, SUPPORTED_LOCALES } from "../locale";

describe("SUPPORTED_LOCALES", () => {
  it("ships English and Urdu", () => {
    expect(SUPPORTED_LOCALES).toEqual(["en", "ur"]);
  });
});

describe("isSupportedLocale", () => {
  it("accepts a shipped locale", () => {
    expect(isSupportedLocale("en")).toBe(true);
    expect(isSupportedLocale("ur")).toBe(true);
  });

  it("rejects an unshipped locale", () => {
    expect(isSupportedLocale("fr")).toBe(false);
  });
});

describe("directionFor", () => {
  it("is rtl for Urdu", () => {
    expect(directionFor("ur")).toBe("rtl");
  });

  it("is ltr for every other locale", () => {
    expect(directionFor("en")).toBe("ltr");
    expect(directionFor("fr")).toBe("ltr");
  });
});
