import { ApiError } from "@schoolhub/api-client";

import {
  applyStarter,
  buildSettingsUpdate,
  buildTemplateContent,
  buildTemplateInput,
  fieldsForSubject,
  foldNestedFieldErrors,
  manualFieldKey,
  mergeFieldsForSubject,
  mergeFieldsWithDraft,
  settingsToFormValues,
  templateToFormValues,
  toRecordField,
  toTemplateQueryParams,
  visibleTemplateFields,
  withUsedRecordFields,
} from "../certificates-helper";
import type { CertificateTemplateFormValues } from "../certificates.schema";
import {
  CATALOGUE,
  certificateDraft,
  certificateSettings,
  certificateStarter,
  certificateTemplate,
  ROLE_ID,
} from "./certificates-fixtures";

const REASON = {
  key: "manual.reason",
  label: "Reason",
  required: true,
  requester_may_fill: true,
};

function formValues(overrides: Partial<CertificateTemplateFormValues> = {}) {
  return { ...templateToFormValues(undefined), ...overrides };
}

describe("toTemplateQueryParams", () => {
  it("leaves out the filters that are blank or not given", () => {
    const params = toTemplateQueryParams({ page: 1, pageSize: 25, search: "", status: undefined });

    expect(params).toEqual({ page: 1, page_size: 25 });
  });
});

describe("templateToFormValues", () => {
  it("starts a new template as a student certificate on the school's chain", () => {
    expect(templateToFormValues(undefined)).toMatchObject({
      category: "custom",
      subject_type: "student",
      requires_approval: true,
      use_default_chain: true,
      approval_chain: [],
    });
  });

  it("opens a template's own chain with the default switched off", () => {
    const values = templateToFormValues(
      certificateTemplate({ approval_chain: [{ kind: "role", role_id: ROLE_ID }] }),
    );

    expect(values.use_default_chain).toBe(false);
    expect(values.approval_chain).toEqual([{ kind: "role", role_id: ROLE_ID }]);
  });
});

describe("applyStarter", () => {
  it("takes the starter's content and keeps the language and rules already set", () => {
    const values = formValues({
      locale: "ur",
      serial_format: "TC-{seq}",
      use_default_chain: false,
    });

    const filled = applyStarter(values, certificateStarter());

    expect(filled).toMatchObject({
      name: "Transfer certificate",
      code: "leaving",
      category: "transfer_certificate",
      locale: "ur",
      serial_format: "TC-{seq}",
      use_default_chain: false,
      one_per_session: true,
    });
    expect(filled.merge_fields).toEqual([REASON]);
    expect(filled.signatory_config).toEqual([
      { title: "Principal", name_source: "approver", name: "", signature_file_id: "" },
    ]);
  });

  it("drops the one-per-session rule with the category that fixed it on", () => {
    const transfer = applyStarter(formValues(), certificateStarter());

    const bonafide = applyStarter(transfer, certificateStarter({ category: "bonafide" }));

    expect(bonafide.one_per_session).toBe(false);
  });

  it("keeps a one-per-session rule the user chose", () => {
    const chosen = formValues({ category: "custom", one_per_session: true });

    const bonafide = applyStarter(chosen, certificateStarter({ category: "bonafide" }));

    expect(bonafide.one_per_session).toBe(true);
  });
});

describe("merge fields", () => {
  it("offers a subject its own record fields and the ones every subject has", () => {
    expect(fieldsForSubject(CATALOGUE, "staff").map((field) => field.key)).toEqual([
      "staff.name",
      "school.name",
    ]);
  });

  it("keeps manual and shared fields for another subject, and drops the old subject's", () => {
    const declared = [REASON, ...CATALOGUE.map(toRecordField)];

    const kept = mergeFieldsForSubject(declared, CATALOGUE, "staff");

    expect(kept.map((field) => field.key)).toEqual(["manual.reason", "staff.name", "school.name"]);
  });

  it("drops nothing while there is no catalogue to check against", () => {
    const declared = CATALOGUE.map(toRecordField);

    expect(mergeFieldsForSubject(declared, [], "staff")).toEqual(declared);
  });

  it("declares a record field typed by hand once, and leaves an unknown one for the API", () => {
    const declared = withUsedRecordFields(
      "{{ student.name }} {{student.name}} {{student.nickname}}",
      [REASON],
      CATALOGUE,
    );

    expect(declared.map((field) => field.key)).toEqual(["manual.reason", "student.name"]);
  });

  it.each([
    ["Reason for leaving", "manual.reason_for_leaving"],
    ["Café visits", "manual.cafe_visits"],
    ["2nd reason", "manual.field_2nd_reason"],
    ["وجہ", "manual.field"],
  ])("makes the key of %s from its label", (label, key) => {
    expect(manualFieldKey(label, [])).toBe(key);
  });

  it("numbers a key that is taken, within the length limit", () => {
    expect(manualFieldKey("Reason", ["manual.reason", "manual.reason_2"])).toBe("manual.reason_3");

    const long = manualFieldKey("a".repeat(60), []);
    const next = manualFieldKey("a".repeat(60), [long]);
    expect(next).toHaveLength(long.length);
    expect(next.endsWith("_2")).toBe(true);
  });
});

describe("buildTemplateContent", () => {
  it("sends null for the chain while the school's own is used", () => {
    const values = formValues({
      use_default_chain: true,
      approval_chain: [{ kind: "any", role_id: "" }],
    });

    expect(buildTemplateContent(values, CATALOGUE).approval_chain).toBeNull();
  });

  it("sends the template's own chain once the school's is switched off", () => {
    const values = formValues({
      use_default_chain: false,
      approval_chain: [{ kind: "role", role_id: ROLE_ID }],
    });

    expect(buildTemplateContent(values, CATALOGUE).approval_chain).toEqual([
      { kind: "role", role_id: ROLE_ID },
    ]);
  });

  it("clears the student-only rules on a staff template", () => {
    const content = buildTemplateContent(
      formValues({
        subject_type: "staff",
        one_per_session: true,
        requestable_in_portal: true,
        merge_fields: [REASON],
      }),
      CATALOGUE,
    );

    expect(content).toMatchObject({ one_per_session: false, requestable_in_portal: false });
    expect(content.merge_fields).toEqual([{ ...REASON, requester_may_fill: false }]);
  });

  it("keeps a transfer certificate to one per session, whatever the switch held", () => {
    const values = formValues({ category: "transfer_certificate", one_per_session: false });

    expect(buildTemplateContent(values, CATALOGUE).one_per_session).toBe(true);
  });

  it("lets only a bonafide certificate go without approval", () => {
    const off = { requires_approval: false };

    expect(
      buildTemplateContent(formValues({ ...off, category: "bonafide" }), []).requires_approval,
    ).toBe(false);
    expect(
      buildTemplateContent(formValues({ ...off, category: "custom" }), []).requires_approval,
    ).toBe(true);
  });

  it("drops a fixed name and signature once the approver signs instead", () => {
    const signatory = { title: "Principal", name: "Sana Malik", signature_file_id: "f1" };
    const values = formValues({
      signatory_config: [
        { ...signatory, name_source: "approver" },
        { ...signatory, name_source: "fixed" },
        { ...signatory, name_source: "fixed", signature_file_id: "" },
      ],
    });

    expect(buildTemplateContent(values, []).signatory_config).toEqual([
      { title: "Principal", name_source: "approver", name: "", signature_file_id: null },
      { ...signatory, name_source: "fixed" },
      { ...signatory, name_source: "fixed", signature_file_id: null },
    ]);
  });

  it("adds the fields that are fixed from then on only when creating", () => {
    const values = formValues({ code: "leaving", locale: "ur" });

    expect(buildTemplateContent(values, [])).not.toHaveProperty("code");
    expect(buildTemplateInput(values, [])).toMatchObject({
      code: "leaving",
      locale: "ur",
      category: "custom",
      subject_type: "student",
    });
  });
});

describe("server refusals", () => {
  it("moves a refusal on a row to the section that holds it", () => {
    const refusal = new ApiError({
      code: "validation_error",
      message: "Invalid.",
      status: 422,
      url: "/document-templates",
      details: [
        { field: "merge_fields[0].label", issue: "Too long." },
        { field: "code", issue: "Taken." },
      ],
    });

    const folded = foldNestedFieldErrors(refusal) as ApiError;

    expect(folded.details.map((detail) => detail.field)).toEqual(["merge_fields", "code"]);
  });

  it("counts a field as visible only while the form shows its input", () => {
    const staff = visibleTemplateFields(formValues({ subject_type: "staff" }));
    expect(staff).not.toContain("one_per_session");
    expect(staff).not.toContain("requires_approval");
    expect(staff).not.toContain("approval_chain");

    const bonafide = visibleTemplateFields(
      formValues({ category: "bonafide", use_default_chain: false }),
    );
    expect(bonafide).toEqual(
      expect.arrayContaining(["requires_approval", "approval_chain", "one_per_session"]),
    );
  });
});

describe("mergeFieldsWithDraft", () => {
  const record = { ...REASON, key: "student.name", label: "Pupil" };

  it("keeps the manual fields already written and takes the rest from the draft", () => {
    const fields = mergeFieldsWithDraft([record, REASON], certificateDraft());

    expect(fields.map((field) => [field.key, field.label])).toEqual([
      ["manual.reason", "Reason"],
      ["student.name", "Student name"],
      ["manual.destination", "Destination"],
    ]);
  });

  it("declares a manual field once when the draft has it too", () => {
    const mine = { ...REASON, key: "manual.destination", label: "Going to" };

    expect(mergeFieldsWithDraft([mine], certificateDraft()).map((field) => field.label)).toEqual([
      "Student name",
      "Destination",
    ]);
  });
});

describe("buildSettingsUpdate", () => {
  const values = settingsToFormValues(
    certificateSettings({
      default_approval_chain: [{ kind: "role", role_id: ROLE_ID }, { kind: "any" }],
    }),
  );

  it("sends nothing when nothing changed", () => {
    expect(buildSettingsUpdate(values, values)).toEqual({});
  });

  it("sends only the setting that changed", () => {
    expect(buildSettingsUpdate({ ...values, tc_requires_clear_dues: false }, values)).toEqual({
      tc_requires_clear_dues: false,
    });
    expect(
      buildSettingsUpdate(
        { ...values, default_approval_chain: [{ kind: "role", role_id: ROLE_ID }] },
        values,
      ),
    ).toEqual({ default_approval_chain: [{ kind: "role", role_id: ROLE_ID }] });
  });
});
