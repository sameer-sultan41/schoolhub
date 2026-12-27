import { ApiError } from "@schoolhub/api-client";

import { refusedFileState } from "../deliveries-helper";

const refusal = (status: number, code: string) =>
  new ApiError({ status, code, message: "Refused.", url: "/report-deliveries/1:download" });

describe("refusedFileState", () => {
  it.each([
    [403, "report_access_changed", "access_changed"],
    [404, "not_found", "expired"],
    [409, "conflict", "none"],
    [403, "permission_denied", null],
    [0, "network_error", null],
  ])("reads a %i %s as %s", (status, code, state) => {
    expect(refusedFileState(refusal(status, code))).toBe(state);
  });
});
