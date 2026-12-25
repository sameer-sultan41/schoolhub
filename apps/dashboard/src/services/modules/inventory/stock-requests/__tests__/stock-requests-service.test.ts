import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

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
    })),
  };
});

const PAGE_META = { pagination: { page: 1, page_size: 100, total_count: 1, total_pages: 1 } };
const ID = "4b0c8f8e-1f2a-4c3d-9e8f-0a1b2c3d4e5f";
const OTHER_ID = "5b0c8f8e-1f2a-4c3d-9e8f-0a1b2c3d4e5f";

beforeEach(() => {
  jest.resetModules();
  for (const mock of [mockGet, mockPost]) {
    mock.mockReset();
    mock.mockResolvedValue({ data: { id: ID } });
  }
  mockGet.mockResolvedValue({ data: [{ id: ID }], meta: PAGE_META });
});

describe("stock-requests-service", () => {
  it("lists the caller's own requests with mine=true", async () => {
    const { fetchRequestPage } = await import("../stock-requests-service");

    await fetchRequestPage({ page: 2, pageSize: 10, mine: true, status: "submitted" });

    expect(mockGet).toHaveBeenCalledWith("/stock-requests", {
      query: { page: 2, page_size: 10, mine: true, status: "submitted" },
    });
  });

  it("reads one request", async () => {
    const { fetchRequest } = await import("../stock-requests-service");

    await expect(fetchRequest(ID)).resolves.toEqual([{ id: ID }]);
    expect(mockGet).toHaveBeenCalledWith(`/stock-requests/${ID}`);
  });

  it("leaves mine out for everyone's requests", async () => {
    const { fetchRequestPage } = await import("../stock-requests-service");

    await fetchRequestPage({ campusId: OTHER_ID });

    expect(mockGet).toHaveBeenCalledWith("/stock-requests", {
      query: { campus_id: OTHER_ID, page_size: 25 },
    });
  });

  it("searches one campus's catalog", async () => {
    const { fetchCatalogPage } = await import("../stock-requests-service");

    await fetchCatalogPage({ search: "chalk", campusId: OTHER_ID, ordering: "name" });

    expect(mockGet).toHaveBeenCalledWith("/stock-catalog", {
      query: { search: "chalk", campus_id: OTHER_ID, ordering: "name", page_size: 25 },
    });
  });

  it("reads the campuses the caller can ask at", async () => {
    const { fetchCatalogCampuses } = await import("../stock-requests-service");
    mockGet.mockResolvedValue({ data: [{ id: ID, name: "Main Campus" }] });

    await expect(fetchCatalogCampuses()).resolves.toEqual([{ id: ID, name: "Main Campus" }]);
    expect(mockGet).toHaveBeenCalledWith("/stock-catalog/campuses");
  });

  it("reads the caller's staff id off their latest request, or null without one", async () => {
    const { fetchOwnRequesterId } = await import("../stock-requests-service");
    mockGet.mockResolvedValueOnce({ data: [{ requested_by_staff_id: OTHER_ID }], meta: PAGE_META });
    mockGet.mockResolvedValueOnce({ data: [], meta: PAGE_META });

    await expect(fetchOwnRequesterId()).resolves.toBe(OTHER_ID);
    await expect(fetchOwnRequesterId()).resolves.toBeNull();
    expect(mockGet).toHaveBeenCalledWith("/stock-requests", {
      query: { page: 1, page_size: 1, mine: true },
    });
  });

  it("creates a request", async () => {
    const { createRequest } = await import("../stock-requests-service");
    const input = { campus_id: OTHER_ID, items: [{ item_id: ID, quantity: "2" }] };

    await createRequest(input);

    expect(mockPost).toHaveBeenCalledWith("/stock-requests", input);
  });

  it("decides and cancels through the request's own actions", async () => {
    const { approveRequest, cancelRequest, rejectRequest } =
      await import("../stock-requests-service");

    await approveRequest(ID);
    await rejectRequest(ID, "Not this term");
    await cancelRequest(ID);

    expect(mockPost.mock.calls).toEqual([
      [`/stock-requests/${ID}:approve`],
      [`/stock-requests/${ID}:reject`, { decision_note: "Not this term" }],
      [`/stock-requests/${ID}:cancel`],
    ]);
  });

  it("issues under the key it is given", async () => {
    const { issueRequest } = await import("../stock-requests-service");
    const input = {
      updated_at: "2026-12-20T09:00:00.123456Z",
      items: [{ item_id: OTHER_ID, quantity: "1" }],
    };

    await issueRequest(ID, input, "key-1");

    expect(mockPost).toHaveBeenCalledWith(`/stock-requests/${ID}:issue`, input, {
      idempotencyKey: "key-1",
    });
  });
});
