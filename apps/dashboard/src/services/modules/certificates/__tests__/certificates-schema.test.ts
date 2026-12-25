import { templateToFormValues } from "../certificates-helper";
import {
  createCertificateSettingsSchema,
  createCertificateTemplateFormSchema,
  type CertificateTemplateFormValues,
} from "../certificates.schema";
import { certificateTemplate } from "./certificates-fixtures";

const schema = createCertificateTemplateFormSchema({
  required: "required",
  tooLong: (max) => `at most ${String(max)}`,
  code: "bad code",
  signatoryName: "name needed",
  chain: (problem, rules) => `${problem} ${String(rules.allowReportsTo)}`,
});

/** The message on each refused path. */
function problems(overrides: Partial<CertificateTemplateFormValues>) {
  const result = schema.safeParse({
    ...templateToFormValues(certificateTemplate()),
    ...overrides,
  });
  if (result.success) return {};
  return Object.fromEntries(
    result.error.issues.map((issue) => [issue.path.join("."), issue.message]),
  );
}

const REPORTS_TO = {
  use_default_chain: false,
  approval_chain: [{ kind: "reports_to" as const, role_id: "" }],
};

describe("createCertificateTemplateFormSchema", () => {
  it("accepts a saved template", () => {
    expect(problems({})).toEqual({});
  });

  it("requires a name, a code and some wording", () => {
    expect(problems({ name: " ", code: "", body_html: "  \n" })).toMatchObject({
      name: "required",
      body_html: "required",
    });
    expect(problems({ code: "" })).toHaveProperty("code");
  });

  it.each(["Leaving", "leaving certificate", "-leaving", "leaving--cert"])(
    "refuses the code %s",
    (code) => {
      expect(problems({ code })).toEqual({ code: "bad code" });
    },
  );

  it("says how long a text may be, at the top level and inside a row", () => {
    const long = "x".repeat(151);

    expect(
      problems({
        name: long,
        signatory_config: [
          { title: "Principal", name_source: "fixed", name: long, signature_file_id: "" },
        ],
      }),
    ).toEqual({ name: "at most 150", "signatory_config.0.name": "at most 150" });
  });

  it("accepts a code joined by a hyphen or an underscore", () => {
    expect(problems({ code: "leaving-cert_2" })).toEqual({});
  });

  it("requires a label on a manual field but not on a record field", () => {
    const field = { label: "", required: true, requester_may_fill: false };

    expect(
      problems({
        merge_fields: [
          { ...field, key: "student.name" },
          { ...field, key: "manual.reason" },
        ],
      }),
    ).toEqual({ "merge_fields.1.label": "required" });
  });

  it("requires a name from a signatory who is the same every time", () => {
    const signatory = { title: "Principal", name: "", signature_file_id: "" };

    expect(
      problems({
        signatory_config: [
          { ...signatory, name_source: "approver" },
          { ...signatory, name_source: "fixed" },
        ],
      }),
    ).toEqual({ "signatory_config.1.name": "name needed" });
  });

  it("refuses Reports-to on a student template and accepts it on a staff one", () => {
    expect(problems({ ...REPORTS_TO, subject_type: "student" })).toEqual({
      approval_chain: "reportsToNotAllowed false",
    });
    expect(problems({ ...REPORTS_TO, subject_type: "staff" })).toEqual({});
  });

  it("checks the chain only while the template uses it", () => {
    const empty = { approval_chain: [], use_default_chain: false };

    expect(problems(empty)).toEqual({ approval_chain: "empty false" });
    expect(problems({ ...empty, use_default_chain: true })).toEqual({});
    expect(problems({ ...empty, category: "bonafide", requires_approval: false })).toEqual({});
  });
});

describe("createCertificateSettingsSchema", () => {
  const settings = createCertificateSettingsSchema({ chain: (problem) => problem });

  function chainMessage(default_approval_chain: { kind: string; role_id: string }[]) {
    const result = settings.safeParse({ default_approval_chain, tc_requires_clear_dues: true });
    return result.success ? null : result.error.issues[0]?.message;
  }

  it("refuses Reports-to, an empty chain and a role step with no role", () => {
    expect(chainMessage([{ kind: "reports_to", role_id: "" }])).toBe("reportsToNotAllowed");
    expect(chainMessage([])).toBe("empty");
    expect(chainMessage([{ kind: "role", role_id: "" }])).toBe("roleMissing");
    expect(chainMessage([{ kind: "any", role_id: "" }])).toBeNull();
  });
});
