import { mfaVerifyPath, reportPath, reportSchedulePath } from "../paths";

describe("mfaVerifyPath", () => {
  it("carries a same-origin next through the second factor", () => {
    const target = new URL(mfaVerifyPath("/platform/plans"), "https://app.schoolhub.test");
    expect(target.pathname).toBe("/mfa/verify");
    expect(target.searchParams.get("next")).toBe("/platform/plans");
  });

  it.each([null, undefined, "//evil.example", "/\\evil.example", "https://evil.example"])(
    "drops %p",
    (next) => {
      expect(mfaVerifyPath(next)).toBe("/mfa/verify");
    },
  );
});

describe("reportPath", () => {
  it("points at one report", () => {
    expect(reportPath("fees.collection-by-day")).toBe("/reports/fees.collection-by-day");
  });
});

describe("reportSchedulePath", () => {
  it("is the address the API's notices link to", () => {
    expect(reportSchedulePath("s1")).toBe("/reports/schedules/s1");
  });
});
