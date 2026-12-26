import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { STAFF_ID, staffQualification } from "@/test-fixtures/staff-records";
import { buildUser } from "@/test-utils";

import {
  buildQualificationChanges,
  buildQualificationInput,
  buildStaffDocumentInput,
  qualificationToFormValues,
  staffRecordAccess,
} from "../staff-records-helper";
import { createStaffQualificationSchema } from "../staff-records.schema";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockDelete = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: mockPatch,
      delete: mockDelete,
      refresh: jest.fn(),
    })),
  };
});

const LIST_QUERY = { query: { page_size: 100, ordering: "-created_at" } };

describe("staff-records service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockResolvedValue({ data: [], meta: {} });
    mockPost.mockResolvedValue({ data: { download_url: "https://files.test/x" } });
    mockPatch.mockResolvedValue({ data: {} });
    mockDelete.mockResolvedValue({ data: null });
  });

  it("calls the document routes", async () => {
    const service = await import("../staff-records-service");
    const input = buildStaffDocumentInput({
      file_id: "f1",
      document_type: "contract",
      title: "Contract",
      notes: "",
      expires_at: "",
    });

    await service.fetchStaffDocuments(STAFF_ID);
    await service.addStaffDocument(STAFF_ID, input);
    await service.verifyStaffDocument("d1", "rejected");
    await service.deleteStaffDocument("d1");

    expect(await service.getStaffDocumentUrl("d1")).toBe("https://files.test/x");
    expect(mockGet).toHaveBeenCalledWith(`/staff/${STAFF_ID}/documents`, LIST_QUERY);
    expect(mockPost.mock.calls).toEqual([
      [`/staff/${STAFF_ID}/documents`, { ...input, notes: null, expires_at: null }],
      ["/staff-documents/d1:verify", { decision: "rejected" }],
      ["/staff-documents/d1:download"],
    ]);
    expect(mockDelete).toHaveBeenCalledWith("/staff-documents/d1");
  });

  it("calls the qualification routes, and sends the version seen when it verifies", async () => {
    const service = await import("../staff-records-service");
    const record = staffQualification();
    const input = buildQualificationInput(qualificationToFormValues(record));

    await service.fetchStaffQualifications(STAFF_ID);
    await service.addStaffQualification(STAFF_ID, input);
    await service.updateStaffQualification("q1", { title: "M.Ed" });
    await service.verifyStaffQualification(record, "verified");
    await service.getStaffQualificationUrl("q1");

    expect(mockGet).toHaveBeenCalledWith(`/staff/${STAFF_ID}/qualifications`, LIST_QUERY);
    expect(mockPatch).toHaveBeenCalledWith("/staff-qualifications/q1", { title: "M.Ed" });
    expect(mockPost.mock.calls).toEqual([
      [`/staff/${STAFF_ID}/qualifications`, input],
      [
        `/staff-qualifications/${record.id}:verify`,
        { decision: "verified", updated_at: record.updated_at },
      ],
      ["/staff-qualifications/q1:download"],
    ]);
  });
});

describe("staff-records helpers", () => {
  it("sends an edit's changed fields only, a cleared one as null", () => {
    const record = staffQualification();
    const values = qualificationToFormValues(record);

    expect(buildQualificationChanges(values, record)).toEqual({});
    expect(
      buildQualificationChanges({ ...values, grade: "", document_file_id: "" }, record),
    ).toEqual({ grade: null, document_file_id: null });
  });

  it("accepts a year up to this one, or none", () => {
    const schema = createStaffQualificationSchema({ required: "r", yearInvalid: "y" }, 2026);
    const accepts = (year_awarded: string) =>
      schema.safeParse({ ...qualificationToFormValues(staffQualification()), year_awarded })
        .success;

    expect(["", "1998", "2026"].every(accepts)).toBe(true);
    expect(["2027", "0", "last year"].some(accepts)).toBe(false);
  });

  it.each([
    ["their own record", ["staff.document.view", "staff.qualification.view"], true, true, true],
    ["a colleague's, no manager key", ["staff.document.view"], false, false, false],
    [
      "a colleague's, may verify both",
      [
        "staff.document.view",
        "staff.document.verify",
        "staff.qualification.view",
        "staff.qualification.verify",
      ],
      false,
      true,
      true,
    ],
    [
      "a colleague's, manages documents only",
      ["staff.document.view", "staff.document.manage", "staff.qualification.view"],
      false,
      true,
      false,
    ],
  ])("%s", (_case, keys, isOwn, documents, qualifications) => {
    const user = buildUser(keys as Parameters<typeof buildUser>[0]);
    const access = staffRecordAccess(user, isOwn ? user.id : "someone-else");

    expect(access.documents.canView).toBe(documents);
    expect(access.qualifications.canView).toBe(qualifications);
  });

  it("treats a person with no account as nobody's own record", () => {
    expect(staffRecordAccess(undefined, undefined).documents.canView).toBe(false);
    expect(staffRecordAccess(buildUser(["staff.document.view"]), null).documents.canView).toBe(
      false,
    );
  });
});
