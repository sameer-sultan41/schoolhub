import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

const mockGet = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({ get: mockGet })),
  };
});

const PAGE = {
  data: [{ id: "x1" }],
  meta: { pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 } },
};

describe("library-catalogue-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockGet.mockResolvedValue(PAGE);
  });

  it("asks the server for one page of the search", async () => {
    const { fetchLibraryCataloguePage } = await import("../library-catalogue-service");

    await fetchLibraryCataloguePage({ search: "atlas", page: 2, pageSize: 10 });

    expect(mockGet).toHaveBeenCalledWith("/library-catalogue", {
      query: { search: "atlas", page: 2, page_size: 10 },
    });
  });

  it("sends no filter that was not given, and returns the rows with their page", async () => {
    const { fetchLibraryCataloguePage } = await import("../library-catalogue-service");

    const page = await fetchLibraryCataloguePage({});

    expect(mockGet).toHaveBeenCalledWith("/library-catalogue", { query: { page_size: 25 } });
    expect(page.items).toEqual([{ id: "x1" }]);
    expect(page.pagination).toEqual(PAGE.meta.pagination);
  });
});
