import { buildReturnInput } from "../asset-assignments-helper";
import { createReturnFormSchema, RETURN_FORM_MESSAGE_KEYS } from "../asset-assignments.schema";

const schema = createReturnFormSchema(RETURN_FORM_MESSAGE_KEYS, "2026-12-10");

const messages = (values: unknown, tested = schema) =>
  tested.safeParse(values).error?.issues.map((issue) => issue.message) ?? [];

describe("the return form", () => {
  it("needs a condition and refuses a date after the school's today", () => {
    expect(messages({ returned_on: "2026-12-10", condition: "" })).toEqual(["required"]);
    expect(messages({ returned_on: "2026-12-11", condition: "good" })).toEqual(["future"]);
    expect(messages({ returned_on: "", condition: "good" })).toEqual(["dateInvalid"]);
    expect(messages({ returned_on: "2026-12-10", condition: "good" })).toEqual([]);
  });

  it("leaves a future date to the server while the school's date is unknown", () => {
    const withoutToday = createReturnFormSchema(RETURN_FORM_MESSAGE_KEYS, undefined);
    expect(messages({ returned_on: "2099-01-01", condition: "good" }, withoutToday)).toEqual([]);
  });

  it("builds the return body", () => {
    expect(buildReturnInput({ returned_on: "2026-12-10", condition: "fair" })).toEqual({
      returned_on: "2026-12-10",
      condition: "fair",
    });
  });
});
