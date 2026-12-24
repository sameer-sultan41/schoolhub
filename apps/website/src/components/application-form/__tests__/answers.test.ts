import type { FormSchemaField } from "@schoolhub/types";
import { checkAnswers, parseFormFields } from "../answers";

const FIELDS: FormSchemaField[] = [
  { key: "school", label: "School", type: "text", required: true },
  { key: "age", label: "Age", type: "number" },
  { key: "joined", label: "Joined", type: "date" },
  { key: "shift", label: "Shift", type: "select", options: ["Morning"] },
  { key: "bus", label: "Bus", type: "boolean", required: true },
];

describe("parseFormFields", () => {
  it("reads a valid form_schema and treats anything else as an empty form", () => {
    expect(parseFormFields({ fields: [FIELDS[0]] })).toHaveLength(1);
    expect(parseFormFields({ fields: [{ key: "Bad Key", label: "x", type: "text" }] })).toEqual([]);
    expect(parseFormFields(undefined)).toEqual([]);
  });
});

describe("checkAnswers", () => {
  it("flags missing required answers and bad values per type", () => {
    const { errors } = checkAnswers(FIELDS, { age: "abc", joined: "yesterday", shift: "Night" });

    expect(errors).toEqual({
      school: "This field is required.",
      age: "Enter a number.",
      joined: "Enter a date.",
      shift: "Pick one of the listed options.",
      bus: "This field is required.",
    });
  });

  it("sends only what was answered, numbers as numbers", () => {
    const { errors, formData, tooLarge } = checkAnswers(FIELDS, {
      school: " City ",
      age: "7",
      bus: true,
    });

    expect(errors).toEqual({});
    expect(formData).toEqual({ school: "City", age: 7, bus: true });
    expect(tooLarge).toBe(false);
  });

  it("counts a character, not a UTF-16 unit, against the limit", () => {
    const emoji = "😀".repeat(150);
    expect(checkAnswers([FIELDS[0] as FormSchemaField], { school: emoji }).errors).toEqual({});
  });
});
