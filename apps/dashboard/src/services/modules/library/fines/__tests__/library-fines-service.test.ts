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

describe("library-fines-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockGet.mockResolvedValue(PAGE);
  });

  it("asks the server for one student's fines of one status", async () => {
    const { fetchLibraryFinePage } = await import("../library-fines-service");

    await fetchLibraryFinePage({ studentId: "s1", status: "posted", page: 1, pageSize: 100 });

    expect(mockGet).toHaveBeenCalledWith("/library-fines", {
      query: { student_id: "s1", status: "posted", page: 1, page_size: 100 },
    });
  });

  it("sends no filter that was not given, and returns the rows with their page", async () => {
    const { fetchLibraryFinePage } = await import("../library-fines-service");

    const page = await fetchLibraryFinePage({});

    expect(mockGet).toHaveBeenCalledWith("/library-fines", { query: { page_size: 25 } });
    expect(page.items).toEqual([{ id: "x1" }]);
    expect(page.pagination).toEqual(PAGE.meta.pagination);
  });
});
