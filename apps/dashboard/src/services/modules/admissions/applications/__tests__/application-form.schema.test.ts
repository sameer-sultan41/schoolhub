import type { FormSchemaField } from "@/services/shared/admissions-form";

import { blankApplicationValues } from "../application-form-helper";
import { createApplicationFormSchema, type ApplicationFormRules } from "../application-form.schema";

const MESSAGES = {
  required: "required",
  tooLong: "tooLong",
  emailInvalid: "emailInvalid",
  numberInvalid: "numberInvalid",
  dateInvalid: "dateInvalid",
  optionInvalid: "optionInvalid",
};

const COMPLETE = {
  ...blankApplicationValues(),
  admission_campaign_id: "c1",
  class_id: "k1",
  applicant_name: "Ali Raza",
  applicant_dob: "2019-04-01",
  guardian_name: "Sara Raza",
  guardian_phone: "0300 1234567",
};

function issues(values: object, rules: Partial<ApplicationFormRules> = {}) {
  const schema = createApplicationFormSchema(MESSAGES, {
    needsCampus: false,
    fields: [],
    answersRequired: false,
    ...rules,
  });
  const result = schema.safeParse({ ...COMPLETE, ...values });
  return Object.fromEntries(
    (result.error?.issues ?? []).map((issue) => [issue.path.join("."), issue.message]),
  );
}

function question(overrides: Partial<FormSchemaField>): FormSchemaField {
  return { key: "answer", label: "Answer", type: "text", ...overrides };
}

describe("createApplicationFormSchema", () => {
  it("takes a complete application with the optional fields blank", () => {
    expect(issues({})).toEqual({});
  });

  it("asks for the fixed fields, and for a campus only when the campaign has none", () => {
    expect(issues({ applicant_name: "  ", guardian_phone: "" })).toEqual({
      applicant_name: "required",
      guardian_phone: "required",
    });
    expect(issues({}, { needsCampus: true })).toEqual({ campus_id: "required" });
  });

  it("checks an email only when one is given", () => {
    expect(issues({ guardian_email: "sara@" })).toEqual({ guardian_email: "emailInvalid" });
  });

  it("requires a required answer only once the application is submitted", () => {
    const fields = [question({ required: true })];

    expect(issues({ form_data: { answer: "" } }, { fields })).toEqual({});
    expect(issues({ form_data: { answer: "" } }, { fields, answersRequired: true })).toEqual({
      "form_data.answer": "required",
    });
  });

  it.each([
    ["text", "a".repeat(151), "tooLong"],
    ["textarea", "a".repeat(501), "tooLong"],
    ["number", "two", "numberInvalid"],
    ["number", "1".repeat(16), "numberInvalid"],
    ["date", "01/04/2019", "dateInvalid"],
    ["select", "Night", "optionInvalid"],
    ["boolean", "Yes", "optionInvalid"],
  ] as const)("refuses a %s answer that does not fit", (type, answer, message) => {
    const fields = [question({ type, options: ["Morning"] })];

    expect(issues({ form_data: { answer } }, { fields })).toEqual({ "form_data.answer": message });
  });

  it.each([
    ["number", "-2.5"],
    ["date", "2019-04-01"],
    ["select", "Morning"],
    ["boolean", "false"],
  ] as const)("takes a %s answer that fits", (type, answer) => {
    const fields = [question({ type, options: ["Morning"] })];

    expect(issues({ form_data: { answer } }, { fields })).toEqual({});
  });
});
