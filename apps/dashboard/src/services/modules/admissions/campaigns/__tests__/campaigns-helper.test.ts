import { FORM_SCHEMA_MAX_FIELDS, utf8JsonSize } from "@/services/shared/admissions-form";

import {
  buildCampaignInput,
  campaignErrorFields,
  canPublishCampaign,
  defaultCampaignFormValues,
  emptyFormField,
  formSchemaToRows,
  isCampaignLive,
  recordToCampaignFormValues,
} from "../campaigns-helper";
import { campaignFormSchema } from "../campaigns.schema";
import { campaignRecord } from "./campaigns-fixtures";

describe("campaigns-helper", () => {
  it("sends a select's options as a list and drops them from every other type", () => {
    const values = {
      ...defaultCampaignFormValues(),
      form_schema: {
        fields: [
          {
            key: "religion",
            label: " Religion ",
            type: "select" as const,
            required: true,
            options: "Islam\n\n Other ",
          },
          {
            key: "notes",
            label: "Notes",
            type: "textarea" as const,
            required: false,
            options: "stale",
          },
        ],
      },
    };

    expect(buildCampaignInput(values).form_schema).toEqual({
      fields: [
        {
          key: "religion",
          label: "Religion",
          type: "select",
          required: true,
          options: ["Islam", "Other"],
        },
        { key: "notes", label: "Notes", type: "textarea", required: false },
      ],
    });
  });

  it("clears a blank campus, seat target and fee, and sends a filled one as typed", () => {
    const blank = buildCampaignInput({ ...defaultCampaignFormValues(), name: " Intake " });
    const filled = buildCampaignInput({
      ...defaultCampaignFormValues(),
      campus_id: "c1",
      seats_target: "40",
      application_fee: "1500.50",
    });

    expect(blank).toMatchObject({
      name: "Intake",
      campus_id: null,
      seats_target: null,
      application_fee: null,
    });
    expect(filled).toMatchObject({ campus_id: "c1", seats_target: 40, application_fee: "1500.50" });
  });

  it("round-trips a stored campaign into the form and back", () => {
    const record = campaignRecord();

    expect(buildCampaignInput(recordToCampaignFormValues(record))).toEqual({
      name: record.name,
      academic_session_id: record.academic_session_id,
      campus_id: null,
      target_class_ids: [],
      start_date: record.start_date,
      end_date: record.end_date,
      seats_target: 40,
      application_fee: null,
      description: "",
      required_documents: ["birth_certificate"],
      form_schema: record.form_schema,
    });
  });

  it("reads a missing or malformed stored form as no fields, and an unknown type as text", () => {
    expect(formSchemaToRows(null)).toEqual([]);
    expect(formSchemaToRows({ fields: "x" })).toEqual([]);
    expect(formSchemaToRows({ fields: [{ key: "a", label: "A", type: "colour" }] })).toEqual([
      { key: "a", label: "A", type: "text", required: false, options: "" },
    ]);
  });

  it("names every builder row's inputs as server error paths", () => {
    const fields = campaignErrorFields(2);

    expect(fields).toContain("start_date");
    expect(fields).toContain("form_schema.fields.1.key");
    expect(fields).toContain("form_schema.fields.1.options");
    expect(fields).not.toContain("form_schema.fields.2.key");
  });

  it("offers publish only to a live campaign that is not on the website yet", () => {
    expect(canPublishCampaign({ status: "draft", is_published_on_website: false })).toBe(true);
    expect(canPublishCampaign({ status: "open", is_published_on_website: true })).toBe(false);
    expect(canPublishCampaign({ status: "closed", is_published_on_website: false })).toBe(false);
    expect(isCampaignLive({ status: "archived" })).toBe(false);
  });

  it("refuses a form over the field cap and a duplicated key", () => {
    const row = (key: string) => ({ ...emptyFormField(), key, label: key });
    const base = recordToCampaignFormValues(campaignRecord());
    const tooMany = Array.from({ length: FORM_SCHEMA_MAX_FIELDS + 1 }, (_, i) => row(`f${i}`));

    const overCap = campaignFormSchema.safeParse({ ...base, form_schema: { fields: tooMany } });
    const duplicated = campaignFormSchema.safeParse({
      ...base,
      form_schema: { fields: [row("dup"), row("dup")] },
    });

    expect(overCap.error?.issues.map((issue) => issue.message)).toContain("tooManyFields");
    expect(duplicated.error?.issues).toEqual([
      expect.objectContaining({
        path: ["form_schema", "fields", 1, "key"],
        message: "keyDuplicate",
      }),
    ]);
  });

  it("refuses a select with no options", () => {
    const base = recordToCampaignFormValues(campaignRecord());
    const select = { ...emptyFormField(), key: "pick", label: "Pick", type: "select" as const };

    const result = campaignFormSchema.safeParse({ ...base, form_schema: { fields: [select] } });

    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ["form_schema", "fields", 0, "options"],
        message: "optionsRequired",
      }),
    ]);
  });

  it("counts UTF-8 bytes the way the API does", () => {
    expect(utf8JsonSize({ a: "b" })).toBe(9);
    // Three Urdu letters (2 bytes each) inside quotes.
    expect(utf8JsonSize("نام")).toBe(8);
    expect(utf8JsonSize("😀")).toBe(6);
    expect(utf8JsonSize("€")).toBe(5);
  });
});
