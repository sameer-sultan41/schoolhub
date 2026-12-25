import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  bulkOutcome,
  DOCUMENT_ID,
  JOB_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import { CERTIFICATE_ID, issuedCertificate } from "./certificate-registry-fixtures";

const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      refresh: jest.fn(),
      downloadBlob: jest.fn(),
    })),
  };
});

const DETAIL = `/issued-certificates/${CERTIFICATE_ID}`;
const ACCEPTED = {
  data: { job_id: JOB_ID, status: "queued", certificate: issuedCertificate() },
};
const WITH_JOB = { certificate: issuedCertificate(), jobId: JOB_ID };

describe("certificate-registry-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
  });

  it("issues a document under its key", async () => {
    const { issueDocument } = await import("../certificate-registry-service");
    mockPost.mockResolvedValue(ACCEPTED);
    const body = { expires_at: "2027-01-31T18:59:59.000Z" };

    await expect(issueDocument(DOCUMENT_ID, body, "key-1")).resolves.toEqual(WITH_JOB);
    expect(mockPost).toHaveBeenCalledWith(`/generated-documents/${DOCUMENT_ID}:issue`, body, {
      idempotencyKey: "key-1",
    });
  });

  it("issues several documents under one key", async () => {
    const { bulkIssueDocuments } = await import("../certificate-registry-service");
    const results = [bulkOutcome({ outcome: "issued" })];
    mockPost.mockResolvedValue({ data: { results, render_job_id: JOB_ID } });

    await expect(bulkIssueDocuments([DOCUMENT_ID], "key-1")).resolves.toEqual({
      results,
      jobId: JOB_ID,
    });
    expect(mockPost).toHaveBeenCalledWith(
      "/generated-documents:bulk-issue",
      { ids: [DOCUMENT_ID] },
      { idempotencyKey: "key-1" },
    );
  });

  it("reads a page of the registry", async () => {
    const { fetchCertificatePage } = await import("../certificate-registry-service");
    const pagination = { page: 1, page_size: 25, total_count: 1, total_pages: 1 };
    mockGet.mockResolvedValue({ data: [issuedCertificate()], meta: { pagination } });

    const page = await fetchCertificatePage({ page: 1, category: "bonafide" });

    expect(page.items).toEqual([issuedCertificate()]);
    expect(mockGet).toHaveBeenCalledWith(
      "/issued-certificates",
      expect.objectContaining({ query: { page: 1, page_size: 25, certificate_type: "bonafide" } }),
    );
  });

  it("reads one certificate", async () => {
    const { fetchCertificate } = await import("../certificate-registry-service");
    mockGet.mockResolvedValue({ data: issuedCertificate() });

    await expect(fetchCertificate(CERTIFICATE_ID)).resolves.toEqual(issuedCertificate());
    expect(mockGet).toHaveBeenCalledWith(DETAIL);
  });

  it("asks for the PDF's link", async () => {
    const { fetchCertificateDownloadUrl } = await import("../certificate-registry-service");
    mockGet.mockResolvedValue({ data: { download_url: "https://files.test/a.pdf" } });

    await expect(fetchCertificateDownloadUrl(CERTIFICATE_ID)).resolves.toBe(
      "https://files.test/a.pdf",
    );
    expect(mockGet).toHaveBeenCalledWith(`${DETAIL}:download`);
  });

  it("asks for a PDF to be made again", async () => {
    const { renderCertificate } = await import("../certificate-registry-service");
    mockPost.mockResolvedValue(ACCEPTED);

    await expect(renderCertificate(CERTIFICATE_ID)).resolves.toEqual(WITH_JOB);
    expect(mockPost).toHaveBeenCalledWith(`${DETAIL}:render`);
  });

  it("issues a duplicate under its key", async () => {
    const { issueDuplicate } = await import("../certificate-registry-service");
    mockPost.mockResolvedValue(ACCEPTED);

    await expect(issueDuplicate(CERTIFICATE_ID, "key-2")).resolves.toEqual(WITH_JOB);
    expect(mockPost).toHaveBeenCalledWith(`${DETAIL}:issue-duplicate`, undefined, {
      idempotencyKey: "key-2",
    });
  });

  it("revokes with the reason, under its key", async () => {
    const { revokeCertificate } = await import("../certificate-registry-service");
    const revoked = issuedCertificate({ status: "revoked" });
    mockPost.mockResolvedValue({ data: revoked });

    await expect(revokeCertificate(CERTIFICATE_ID, "Wrong name", "key-3")).resolves.toEqual(
      revoked,
    );
    expect(mockPost).toHaveBeenCalledWith(
      `${DETAIL}:revoke`,
      { reason: "Wrong name" },
      { idempotencyKey: "key-3" },
    );
  });
});
