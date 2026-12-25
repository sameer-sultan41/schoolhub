import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  approvalStep,
  bulkOutcome,
  certificateApprovalRow,
  certificateDocument,
  certificateDocumentRow,
  DOCUMENT_ID,
  DOCUMENT_TEMPLATE,
  JOB_ID,
  STUDENT_ID,
} from "./certificate-documents-fixtures";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockDownloadBlob = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: mockPatch,
      delete: jest.fn(),
      refresh: jest.fn(),
      downloadBlob: mockDownloadBlob,
    })),
  };
});

const DETAIL = `/generated-documents/${DOCUMENT_ID}`;

describe("certificate-documents-service", () => {
  beforeEach(() => {
    jest.resetModules();
    for (const mock of [mockGet, mockPost, mockPatch, mockDownloadBlob]) mock.mockReset();
  });

  it("reads a page of documents", async () => {
    const { fetchDocumentPage } = await import("../certificate-documents-service");
    const pagination = { page: 1, page_size: 25, total_count: 1, total_pages: 1 };
    mockGet.mockResolvedValue({ data: [certificateDocumentRow()], meta: { pagination } });

    const page = await fetchDocumentPage({ page: 1, requestedInPortal: true });

    expect(page.items).toEqual([certificateDocumentRow()]);
    expect(mockGet).toHaveBeenCalledWith(
      "/generated-documents",
      expect.objectContaining({ query: { page: 1, page_size: 25, requested_in_portal: true } }),
    );
  });

  it("reads one document", async () => {
    const { fetchDocument } = await import("../certificate-documents-service");
    mockGet.mockResolvedValue({ data: certificateDocument() });

    await expect(fetchDocument(DOCUMENT_ID)).resolves.toEqual(certificateDocument());
    expect(mockGet).toHaveBeenCalledWith(DETAIL);
  });

  it("creates a draft", async () => {
    const { createDocument } = await import("../certificate-documents-service");
    const input = { document_template_id: DOCUMENT_TEMPLATE.id, student_id: STUDENT_ID };
    mockPost.mockResolvedValue({ data: certificateDocument() });

    await expect(createDocument(input)).resolves.toEqual(certificateDocument());
    expect(mockPost).toHaveBeenCalledWith("/generated-documents", input);
  });

  it("changes a draft", async () => {
    const { updateDocument } = await import("../certificate-documents-service");
    mockPatch.mockResolvedValue({ data: certificateDocument() });

    await updateDocument(DOCUMENT_ID, { purpose: "Visa" });

    expect(mockPatch).toHaveBeenCalledWith(DETAIL, { purpose: "Visa" });
  });

  it("downloads the preview from the document's own route", async () => {
    const { previewDocument } = await import("../certificate-documents-service");
    const pdf = new Blob(["%PDF"]);
    mockDownloadBlob.mockResolvedValue(pdf);

    await expect(previewDocument(DOCUMENT_ID)).resolves.toBe(pdf);
    expect(mockDownloadBlob).toHaveBeenCalledWith(`${DETAIL}:preview`);
  });

  it("cancels with the reason", async () => {
    const { cancelDocument } = await import("../certificate-documents-service");
    mockPost.mockResolvedValue({ data: certificateDocument({ status: "cancelled" }) });

    await cancelDocument(DOCUMENT_ID, "Asked for twice");

    expect(mockPost).toHaveBeenCalledWith(`${DETAIL}:cancel`, { reason: "Asked for twice" });
  });

  it("submits a draft and hands back what it became", async () => {
    const { submitDocument } = await import("../certificate-documents-service");
    const submitted = certificateDocument({ status: "pending_approval" });
    mockPost.mockResolvedValue({ data: submitted });

    await expect(submitDocument(DOCUMENT_ID)).resolves.toEqual(submitted);
    expect(mockPost).toHaveBeenCalledWith(`${DETAIL}:submit-for-approval`);
  });

  it("submits several and hands back each one's result", async () => {
    const { bulkSubmitDocuments } = await import("../certificate-documents-service");
    mockPost.mockResolvedValue({ data: { results: [bulkOutcome()] } });

    await expect(bulkSubmitDocuments([DOCUMENT_ID])).resolves.toEqual([bulkOutcome()]);
    expect(mockPost).toHaveBeenCalledWith("/generated-documents:bulk-submit", {
      ids: [DOCUMENT_ID],
    });
  });

  it("starts a bulk preparation under its idempotency key", async () => {
    const { bulkGenerateDocuments } = await import("../certificate-documents-service");
    const input = { document_template_id: DOCUMENT_TEMPLATE.id, class_id: "class-1" };
    mockPost.mockResolvedValue({ data: { job_id: JOB_ID, status: "queued" } });

    await expect(bulkGenerateDocuments(input, "key-1")).resolves.toEqual({ jobId: JOB_ID });
    expect(mockPost).toHaveBeenCalledWith("/generated-documents:bulk-generate", input, {
      idempotencyKey: "key-1",
    });
  });

  it("reads a page of the approval queue from its own route", async () => {
    const { fetchWaitingDocumentPage } = await import("../certificate-documents-service");
    const pagination = { page: 1, page_size: 25, total_count: 1, total_pages: 1 };
    mockGet.mockResolvedValue({ data: [certificateApprovalRow()], meta: { pagination } });

    const page = await fetchWaitingDocumentPage({ page: 1, category: "bonafide" });

    expect(page.items).toEqual([certificateApprovalRow()]);
    expect(mockGet).toHaveBeenCalledWith(
      "/certificate-approvals",
      expect.objectContaining({ query: { page: 1, page_size: 25, category: "bonafide" } }),
    );
  });

  it("reads and previews a waiting document through the queue", async () => {
    const { fetchWaitingDocument, previewWaitingDocument } =
      await import("../certificate-documents-service");
    const waiting = certificateDocument({
      status: "pending_approval",
      approvals: [approvalStep()],
    });
    const pdf = new Blob(["%PDF"]);
    mockGet.mockResolvedValue({ data: waiting });
    mockDownloadBlob.mockResolvedValue(pdf);

    await expect(fetchWaitingDocument(DOCUMENT_ID)).resolves.toEqual(waiting);
    await expect(previewWaitingDocument(DOCUMENT_ID)).resolves.toBe(pdf);

    expect(mockGet).toHaveBeenCalledWith(`/certificate-approvals/${DOCUMENT_ID}`);
    expect(mockDownloadBlob).toHaveBeenCalledWith(`/certificate-approvals/${DOCUMENT_ID}:preview`);
  });

  it.each([
    ["  Checked  ", { level: 2, note: "Checked" }],
    ["", { level: 2 }],
  ])("approves with the note %j", async (note, body) => {
    const { approveDocument } = await import("../certificate-documents-service");
    const approved = certificateDocument({ status: "approved" });
    mockPost.mockResolvedValue({ data: approved });

    await expect(approveDocument(DOCUMENT_ID, 2, note)).resolves.toEqual(approved);
    expect(mockPost).toHaveBeenCalledWith(`${DETAIL}:approve`, body);
  });

  it("rejects with the reason", async () => {
    const { rejectDocument } = await import("../certificate-documents-service");
    mockPost.mockResolvedValue({ data: certificateDocument({ status: "rejected" }) });

    await rejectDocument(DOCUMENT_ID, 2, "Wrong date of birth");

    expect(mockPost).toHaveBeenCalledWith(`${DETAIL}:reject`, {
      level: 2,
      reason: "Wrong date of birth",
    });
  });

  it.each([
    ["Checked", { items: [{ id: DOCUMENT_ID, level: 2 }], note: "Checked" }],
    ["", { items: [{ id: DOCUMENT_ID, level: 2 }] }],
  ])("approves several under the note %j", async (note, body) => {
    const { bulkApproveDocuments } = await import("../certificate-documents-service");
    mockPost.mockResolvedValue({ data: { results: [bulkOutcome()] } });

    const items = [{ id: DOCUMENT_ID, level: 2 }];
    await expect(bulkApproveDocuments(items, note)).resolves.toEqual([bulkOutcome()]);
    expect(mockPost).toHaveBeenCalledWith("/generated-documents:bulk-approve", body);
  });

  it("reads who a step may be given to, and gives it", async () => {
    const { fetchEligibleApprovers, reassignDocument } =
      await import("../certificate-documents-service");
    const input = { level: 1, assignee_user_id: "user-2", reason: "On leave" };
    mockGet.mockResolvedValue({ data: [{ id: "user-2", name: "Omar Farooq" }] });
    mockPost.mockResolvedValue({ data: certificateDocument({ status: "pending_approval" }) });

    await expect(fetchEligibleApprovers(DOCUMENT_ID)).resolves.toEqual([
      { id: "user-2", name: "Omar Farooq" },
    ]);
    await reassignDocument(DOCUMENT_ID, input);

    expect(mockGet).toHaveBeenCalledWith(`${DETAIL}/eligible-approvers`);
    expect(mockPost).toHaveBeenCalledWith(`${DETAIL}:reassign`, input);
  });
});
