import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();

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
    })),
  };
});

const PAGE_META = { pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 } };
const ID = "4b0c8f8e-1f2a-4c3d-9e8f-0a1b2c3d4e5f";

beforeEach(() => {
  jest.resetModules();
  for (const mock of [mockGet, mockPost, mockPatch]) mock.mockReset();
  mockGet.mockResolvedValue({ data: [], meta: PAGE_META });
  mockPost.mockResolvedValue({ data: { id: ID }, meta: undefined });
  mockPatch.mockResolvedValue({ data: { id: ID } });
});

describe("application-documents-service", () => {
  it("lists one application's documents of a type", async () => {
    const { fetchApplicationDocumentPage } = await import("../application-documents-service");

    await fetchApplicationDocumentPage({
      applicationId: ID,
      documentType: "photo",
      verificationStatus: "pending",
    });

    expect(mockGet).toHaveBeenCalledWith("/application-documents", {
      query: {
        application: ID,
        document_type: "photo",
        verification_status: "pending",
        page_size: 25,
      },
    });
  });

  it("attaches, downloads, verifies and rejects a document on its own paths", async () => {
    const service = await import("../application-documents-service");
    const input = {
      application_id: ID,
      document_type: "photo" as const,
      title: "Photo",
      file_id: ID,
    };

    await service.fetchApplicationDocument(ID);
    await service.attachApplicationDocument(input);
    await service.fetchApplicationDocumentDownload(ID);
    await service.verifyApplicationDocument(ID);
    await service.rejectApplicationDocument(ID, { reason: "Blurred." });

    expect(mockGet).toHaveBeenCalledWith(`/application-documents/${ID}`);
    expect(mockPost).toHaveBeenCalledWith("/application-documents", input);
    expect(mockPost).toHaveBeenCalledWith(`/application-documents/${ID}:download`);
    expect(mockPost).toHaveBeenCalledWith(`/application-documents/${ID}:verify`);
    expect(mockPost).toHaveBeenCalledWith(`/application-documents/${ID}:reject`, {
      reason: "Blurred.",
    });
  });
});
