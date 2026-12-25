import { CERTIFICATE_DOCUMENT_STATUSES } from "../certificate-documents-constant";
import {
  blankRequiredFields,
  isBulkItemDone,
  isPurposeRequired,
  isTypedField,
  manualFields,
  mergeFieldLabel,
  submissionResult,
  approvalResult,
  toBulkGenerateBody,
  toBulkGenerateResult,
  toDocumentCreateBody,
  toDocumentQueryParams,
  toDocumentUpdateBody,
  toManualValues,
  toTypedValuesBody,
  waitingLevel,
} from "../certificate-documents-helper";
import {
  createCertificateBulkSchema,
  createCertificateDocumentSchema,
  type CertificateBulkFormValues,
  type CertificateDocumentFormValues,
} from "../certificate-documents.schema";
import {
  approvalStep,
  certificateApprovalRow,
  certificateDocument,
  DOCUMENT_TEMPLATE,
  STAFF_ID,
  STUDENT_ID,
} from "./certificate-documents-fixtures";

const FIELDS = DOCUMENT_TEMPLATE.merge_fields;

function bulkValues(overrides: Partial<CertificateBulkFormValues> = {}): CertificateBulkFormValues {
  return {
    document_template_id: DOCUMENT_TEMPLATE.id,
    target: "section_id",
    section_id: "section-1",
    class_id: "class-1",
    department_id: "department-1",
    student_ids: [{ id: STUDENT_ID, name: "Ayesha Khan" }],
    staff_ids: [{ id: STAFF_ID, name: "Bilal Ahmed" }],
    purpose: "",
    manual: {},
    ...overrides,
  };
}

describe("toDocumentQueryParams", () => {
  it("sends the documents the office prepared as false, not as no filter", () => {
    expect(toDocumentQueryParams({ requestedInPortal: false, status: "" })).toEqual({
      requested_in_portal: false,
    });
  });

  it("uses the API's name for every filter", () => {
    expect(
      toDocumentQueryParams({
        page: 1,
        pageSize: 25,
        ordering: "-created_at",
        search: "khan",
        status: "draft",
        category: "custom",
        subjectType: "staff",
        requestedInPortal: true,
      }),
    ).toEqual({
      page: 1,
      page_size: 25,
      ordering: "-created_at",
      search: "khan",
      status: "draft",
      category: "custom",
      subject_type: "staff",
      requested_in_portal: true,
    });
  });
});

describe("the typed fields", () => {
  it("are the template's manual ones, in its order", () => {
    expect(manualFields(FIELDS)).toEqual([
      { name: "manual.conduct", label: "Conduct", required: true },
      { name: "manual.remarks", label: "Remarks", required: false },
    ]);
    expect(manualFields(undefined)).toEqual([]);
  });

  it("include a purpose only a template that prints it can require", () => {
    expect(isPurposeRequired(FIELDS)).toBe(true);
    expect(isPurposeRequired([])).toBe(false);
  });

  it("tell what the office types from what the record holds", () => {
    expect(["manual.conduct", "document.purpose", "student.father_name"].map(isTypedField)).toEqual(
      [true, true, false],
    );
  });

  it("take their values from the document, and are blank without one", () => {
    expect(toManualValues(FIELDS, { "manual.conduct": "Good" })).toEqual({
      conduct: "Good",
      remarks: "",
    });
  });

  it("name each required one left blank, spaces included, but nothing the record holds", () => {
    expect(blankRequiredFields(FIELDS, { purpose: " ", manual: { conduct: "  " } })).toEqual([
      "manual.conduct",
      "purpose",
    ]);
    expect(blankRequiredFields(FIELDS, { purpose: "", manual: {} })).toContain("manual.conduct");
    expect(blankRequiredFields(FIELDS, { purpose: "Visa", manual: { conduct: "Good" } })).toEqual(
      [],
    );
    expect(blankRequiredFields([], { purpose: "", manual: {} })).toEqual([]);
  });

  it("go back under the API's keys, trimmed", () => {
    expect(toTypedValuesBody({ purpose: " Visa ", manual: { conduct: " Good " } })).toEqual({
      purpose: "Visa",
      manual: { "manual.conduct": "Good" },
    });
  });

  it("send only what changed in an edit", () => {
    const values = { purpose: " Visa ", manual: { conduct: " Good ", remarks: "" } };

    expect(toDocumentUpdateBody(values, { manual: { conduct: true } })).toEqual({
      manual: { "manual.conduct": "Good" },
    });
    expect(toDocumentUpdateBody(values, { purpose: true })).toEqual({ purpose: "Visa" });
    // A cleared field is a change too.
    expect(toDocumentUpdateBody(values, { manual: { remarks: true } })).toEqual({
      manual: { "manual.remarks": "" },
    });
    expect(toDocumentUpdateBody(values, {})).toEqual({});
  });
});

describe("mergeFieldLabel", () => {
  it("is the template's label, or the key in words without one", () => {
    expect(mergeFieldLabel("student.father_name", FIELDS)).toBe("Father's name");
    expect(mergeFieldLabel("student.father_name", undefined)).toBe("Father name");
  });
});

describe("toDocumentCreateBody", () => {
  const values: CertificateDocumentFormValues = {
    document_template_id: DOCUMENT_TEMPLATE.id,
    student_id: STUDENT_ID,
    staff_id: STAFF_ID,
    purpose: "Visa",
    manual: {},
  };

  it.each([
    ["student", { student_id: STUDENT_ID }],
    ["staff", { staff_id: STAFF_ID }],
    ["other", {}],
  ] as const)("names only the person a %s template is about", (subject, person) => {
    expect(toDocumentCreateBody(values, subject)).toEqual({
      document_template_id: DOCUMENT_TEMPLATE.id,
      purpose: "Visa",
      manual: {},
      ...person,
    });
  });

  it("sends null for a person not chosen", () => {
    expect(toDocumentCreateBody({ ...values, student_id: "" }, "student")).toEqual(
      expect.objectContaining({ student_id: null }),
    );
  });
});

describe("toBulkGenerateBody", () => {
  it.each([
    ["section_id", "section-1"],
    ["class_id", "class-1"],
    ["department_id", "department-1"],
    ["student_ids", [STUDENT_ID]],
    ["staff_ids", [STAFF_ID]],
  ] as const)("names only the %s chosen", (target, sent) => {
    expect(toBulkGenerateBody(bulkValues({ target }))).toEqual({
      document_template_id: DOCUMENT_TEMPLATE.id,
      purpose: "",
      manual: {},
      [target]: sent,
    });
  });
});

const paths = (result: { error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((issue) => issue.path.join("."));

describe("createCertificateDocumentSchema", () => {
  const blank: CertificateDocumentFormValues = {
    document_template_id: DOCUMENT_TEMPLATE.id,
    student_id: "",
    staff_id: "",
    purpose: "",
    manual: { conduct: "", remarks: "" },
  };
  const schemaFor = (subject_type: "student" | "staff" | "other") =>
    createCertificateDocumentSchema({ required: "Required" }, [
      { ...DOCUMENT_TEMPLATE, subject_type },
    ]);

  it.each([
    ["student", ["student_id", "manual.conduct", "purpose"]],
    ["staff", ["staff_id", "manual.conduct", "purpose"]],
    ["other", ["manual.conduct", "purpose"]],
  ] as const)("asks for all a template about %s needs at once", (subject, needed) => {
    expect(paths(schemaFor(subject).safeParse(blank))).toEqual(needed);
  });

  it("asks only for a template until one is chosen", () => {
    const result = schemaFor("student").safeParse({ ...blank, document_template_id: "" });
    expect(paths(result)).toEqual(["document_template_id"]);
  });
});

describe("createCertificateBulkSchema", () => {
  const schema = createCertificateBulkSchema({ required: "Required" }, []);

  it("asks for every required value the template leaves to the office", () => {
    const withTemplate = createCertificateBulkSchema({ required: "Required" }, [DOCUMENT_TEMPLATE]);
    expect(paths(withTemplate.safeParse(bulkValues()))).toEqual(["manual.conduct", "purpose"]);
  });

  it("asks for the group the target names, on its own input", () => {
    const result = schema.safeParse(bulkValues({ target: "staff_ids", staff_ids: [] }));
    expect(result.error?.issues.map((issue) => [issue.path, issue.message])).toEqual([
      [["staff_ids"], "Required"],
    ]);
  });

  it("ignores the groups the target doesn't name", () => {
    expect(schema.safeParse(bulkValues({ class_id: "", staff_ids: [] })).success).toBe(true);
  });
});

describe("submissionResult", () => {
  it.each([
    ["approved", certificateDocument({ status: "approved" })],
    ["sent", certificateDocument({ status: "pending_approval", approvals: [approvalStep()] })],
    [
      "sentSkipping",
      certificateDocument({
        status: "pending_approval",
        approvals: [approvalStep({ decision: "skipped" }), approvalStep({ level: 2 })],
      }),
    ],
  ])("is %s", (expected, document) => {
    expect(submissionResult(document)).toBe(expected);
  });
});

describe("approvalResult", () => {
  it.each([
    ["pending_approval", "nextStep"],
    ["approved", "approved"],
    ["issued", "issued"],
  ] as const)("reads %s as %s", (status, expected) => {
    expect(approvalResult({ status })).toBe(expected);
  });
});

describe("isBulkItemDone", () => {
  it.each([
    ["approved", true],
    ["pending_approval", true],
    ["issued", true],
    ["refused", false],
    ["not_found", false],
    ["failed", false],
  ] as const)("reads %s as %s", (outcome, done) => {
    expect(isBulkItemDone({ outcome })).toBe(done);
  });
});

describe("toBulkGenerateResult", () => {
  it("reads the drafts made and who was left out", () => {
    expect(
      toBulkGenerateResult({
        total: 3,
        generated: 1,
        failed: 2,
        failures: [
          { subject_id: STUDENT_ID, code: "invalid", message: "Father's name has no value." },
          { subject_id: STAFF_ID, code: "invalid" },
        ],
      }),
    ).toEqual({
      generated: 1,
      failures: [
        { subjectId: STUDENT_ID, message: "Father's name has no value." },
        { subjectId: STAFF_ID, message: "" },
      ],
    });
  });

  it("reads a job that stopped part-way, or left no result", () => {
    expect(toBulkGenerateResult({ generated: 4 })).toEqual({ generated: 4, failures: [] });
    expect(toBulkGenerateResult(null)).toEqual({ generated: 0, failures: [] });
  });

  it("drops a failure that names nobody", () => {
    expect(
      toBulkGenerateResult({ generated: 0, failures: [null, { code: "x" }] }).failures,
    ).toEqual([]);
  });
});

describe("waitingLevel", () => {
  it("is the level a queue row shows", () => {
    expect(waitingLevel(certificateApprovalRow({ current_level: 2 }))).toBe(2);
    expect(waitingLevel(certificateApprovalRow({ current_level: null }))).toBe(0);
  });

  it("is the lowest step still waiting of a document in full", () => {
    const approvals = [
      approvalStep({ level: 3 }),
      approvalStep({ level: 1, decision: "approved" }),
      approvalStep({ level: 2 }),
    ];

    expect(waitingLevel(certificateDocument({ approvals }))).toBe(2);
    expect(waitingLevel(certificateDocument({ approvals: [] }))).toBe(0);
  });
});

it("lists the statuses in the order a document passes through them", () => {
  expect(CERTIFICATE_DOCUMENT_STATUSES).toEqual([
    "draft",
    "pending_approval",
    "approved",
    "issued",
    "rejected",
    "cancelled",
  ]);
});
