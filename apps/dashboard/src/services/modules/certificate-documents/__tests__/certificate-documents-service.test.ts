import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  bulkOutcome,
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
      expect.objectContaining({ query: { page: 1, requested_in_portal: true } }),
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
});
