import { ApiError } from "@schoolhub/api-client";
import { describeFailure } from "../admissions-errors";

function apiError(status: number, details: { field: string; issue: string }[] = []) {
  return new ApiError({ code: "x", message: "m", status, url: "u", details });
}

describe("describeFailure", () => {
  it("maps the API's field errors and marks a 4xx as answered", () => {
    expect(describeFailure(apiError(400, [{ field: "phone", issue: "Bad." }]))).toEqual({
      fields: { phone: "Bad." },
      answered: true,
    });
  });

  it("keeps a network failure and a 5xx unanswered, so a retry replays its key", () => {
    expect(describeFailure(apiError(0)).answered).toBe(false);
    expect(describeFailure(apiError(503)).answered).toBe(false);
    expect(describeFailure(new TypeError("offline"))).toEqual({ fields: {}, answered: false });
  });
});
