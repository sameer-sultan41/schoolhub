import type { FormSchemaField } from "@/services/shared/admissions-form";
import { CLASS_ID } from "@/test-fixtures/academics";

import { campaignRecord } from "../../campaigns/__tests__/campaigns-fixtures";
import {
  admittedClasses,
  applicationToFormValues,
  blankApplicationValues,
  buildAnswers,
  buildApplicationInput,
  buildApplicationUpdateInput,
  campaignsTakingApplications,
} from "../application-form-helper";
import { applicationRecord } from "./applications-fixtures";

const FIELDS: FormSchemaField[] = [
  { key: "previous_school", label: "Previous school", type: "text", required: true },
  { key: "siblings", label: "Siblings here", type: "number" },
  { key: "needs_transport", label: "Needs transport", type: "boolean" },
  { key: "shift", label: "Shift", type: "select", options: ["Morning", "Evening"] },
];

describe("buildAnswers", () => {
  it("sends each answer in its question's type and leaves blanks out", () => {
    expect(
      buildAnswers(FIELDS, {
        previous_school: " Little Stars ",
        siblings: "0",
        needs_transport: "false",
        shift: "",
      }),
    ).toEqual({ previous_school: "Little Stars", siblings: 0, needs_transport: false });
  });

  it("drops an answer to a question the campaign does not ask", () => {
    expect(buildAnswers(FIELDS, { removed_question: "Yes" })).toEqual({});
  });
});

describe("buildApplicationInput", () => {
  it("leaves out a campus that was not asked for", () => {
    const values = { ...blankApplicationValues(), admission_campaign_id: "c1", form_data: {} };

    expect(buildApplicationInput(values, FIELDS)).not.toHaveProperty("campus_id");
    expect(buildApplicationInput({ ...values, campus_id: "k1" }, FIELDS)).toHaveProperty(
      "campus_id",
      "k1",
    );
  });
});

describe("buildApplicationUpdateInput", () => {
  const record = applicationRecord({
    form_data: { previous_school: "Little Stars", siblings: 2, removed_question: "Yes" },
  });
  const initial = applicationToFormValues(record, FIELDS);

  it("is empty when nothing changed", () => {
    expect(buildApplicationUpdateInput(initial, initial, FIELDS)).toEqual({});
  });

  it("sends only the fields changed, a cleared one as blank", () => {
    const values = { ...initial, guardian_phone: "0300 7654321", guardian_email: "" };

    expect(buildApplicationUpdateInput(values, initial, FIELDS)).toEqual({
      guardian_phone: "0300 7654321",
      guardian_email: "",
    });
  });

  it("sends every answer when one changed, as the API replaces them", () => {
    const values = { ...initial, form_data: { ...initial.form_data, siblings: "3" } };

    expect(buildApplicationUpdateInput(values, initial, FIELDS)).toEqual({
      form_data: { previous_school: "Little Stars", siblings: 3 },
    });
  });
});

describe("campaignsTakingApplications", () => {
  const campaign = campaignRecord({ start_date: "2027-01-01", end_date: "2027-03-31" });

  it.each([
    ["2026-12-31", 0],
    ["2027-01-01", 1],
    ["2027-03-31", 1],
    ["2027-04-01", 0],
    [undefined, 1],
  ])("on %s lists %i", (today, count) => {
    expect(campaignsTakingApplications([campaign], today)).toHaveLength(count);
  });
});

describe("admittedClasses", () => {
  const classes = [
    { id: CLASS_ID, name: "Grade 1" },
    { id: "other-class", name: "Grade 2" },
  ];

  it("lists every class for a campaign that targets none", () => {
    expect(admittedClasses(campaignRecord({ target_class_ids: [] }), classes)).toEqual(classes);
  });

  it("lists only the targeted ones otherwise", () => {
    expect(admittedClasses(campaignRecord({ target_class_ids: [CLASS_ID] }), classes)).toEqual([
      classes[0],
    ]);
  });
});
