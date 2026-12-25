import { ApiError } from "@schoolhub/api-client";

import { refusalReason } from "../refusal-reason";

describe("refusalReason", () => {
  it("reads a refusal's meta.reason, and null when it carries none", () => {
    const refusal = (meta?: Record<string, unknown>) =>
      new ApiError({
        code: "conflict",
        message: "x",
        status: 409,
        url: "/api/v1/x",
        ...(meta ? { meta } : {}),
      });

    expect(refusalReason(refusal({ reason: "domain_taken" }))).toBe("domain_taken");
    expect(refusalReason(refusal())).toBeNull();
    expect(refusalReason(refusal({ reason: 3 }))).toBeNull();
    expect(refusalReason(new Error("boom"))).toBeNull();
  });
});
