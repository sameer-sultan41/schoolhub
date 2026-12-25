import { ApiError } from "@schoolhub/api-client";

import { conflictMessage } from "../conflict-message";

const REASON = "Titles still use this category.";

const refusal = (status: number) =>
  new ApiError({ code: "conflict", message: REASON, status, url: "/book-categories/c1" });

describe("conflictMessage", () => {
  it("gives a 409's own sentence", () => {
    expect(conflictMessage(refusal(409))).toBe(REASON);
  });

  it("leaves any other error to the usual mapping", () => {
    expect(conflictMessage(refusal(422))).toBeUndefined();
    expect(conflictMessage(new Error("offline"))).toBeUndefined();
  });
});
