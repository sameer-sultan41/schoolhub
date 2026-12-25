import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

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

const PAGE = {
  data: [{ id: "x1" }],
  meta: { pagination: { page: 1, page_size: 100, total_count: 1, total_pages: 1 } },
};

/** One file for the four thin services: each call's method, path and body. */
describe("library services", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset().mockResolvedValue(PAGE);
    mockPost.mockReset().mockResolvedValue({ data: { id: "x1" } });
    mockPatch.mockReset().mockResolvedValue({ data: { id: "x1" } });
    mockDelete.mockReset().mockResolvedValue({});
  });

  it("title page sends the filters under the API's names and leaves blanks out", async () => {
    const { BookTitlesService } = await import("../titles");

    await BookTitlesService.fetchTitlePage({
      page: 2,
      pageSize: 25,
      search: "",
      ordering: "-title",
      categoryId: "c1",
      available: false,
    });

    expect(mockGet).toHaveBeenCalledWith(
      "/book-titles",
      expect.objectContaining({
        query: {
          page: 2,
          page_size: 25,
          ordering: "-title",
          category_id: "c1",
          available: false,
        },
      }),
    );
  });

  it("titles are read, created, changed and deleted at their own paths", async () => {
    const { BookTitlesService } = await import("../titles");
    const input = { title: "Aangan", authors: "Khadija Mastoor" };

    mockGet.mockResolvedValue({ data: { id: "t1" } });
    await expect(BookTitlesService.fetchTitle("t1")).resolves.toEqual({ id: "t1" });
    await BookTitlesService.createTitle(input);
    await BookTitlesService.updateTitle("t1", { subtitle: "" });
    await BookTitlesService.deleteTitle("t1");

    expect(mockGet).toHaveBeenCalledWith("/book-titles/t1");
    expect(mockPost).toHaveBeenCalledWith("/book-titles", input);
    expect(mockPatch).toHaveBeenCalledWith("/book-titles/t1", { subtitle: "" });
    expect(mockDelete).toHaveBeenCalledWith("/book-titles/t1");
  });

  it("copy page filters by title and status; copies are created and changed", async () => {
    const { BookCopiesService } = await import("../copies");

    await BookCopiesService.fetchCopyPage({ bookTitleId: "t1", status: "lost" });
    await BookCopiesService.createCopy({ book_title_id: "t1" });
    await BookCopiesService.updateCopy("k1", { status: "withdrawn" });

    expect(mockGet).toHaveBeenCalledWith(
      "/book-copies",
      expect.objectContaining({ query: { book_title_id: "t1", status: "lost", page_size: 25 } }),
    );
    expect(mockPost).toHaveBeenCalledWith("/book-copies", { book_title_id: "t1" });
    expect(mockPatch).toHaveBeenCalledWith("/book-copies/k1", { status: "withdrawn" });
  });

  it("categories list by parent, and are created, changed and deleted", async () => {
    const { BookCategoriesService } = await import("../categories");
    const input = { name: "Fiction", parent_id: null, description: "" };

    await BookCategoriesService.fetchCategoryPage({ parentId: "c1" });
    await BookCategoriesService.createCategory(input);
    await BookCategoriesService.updateCategory("c1", input);
    await BookCategoriesService.deleteCategory("c1");

    expect(mockGet).toHaveBeenCalledWith(
      "/book-categories",
      expect.objectContaining({ query: { parent_id: "c1", page_size: 25 } }),
    );
    expect(mockPost).toHaveBeenCalledWith("/book-categories", input);
    expect(mockPatch).toHaveBeenCalledWith("/book-categories/c1", input);
    expect(mockDelete).toHaveBeenCalledWith("/book-categories/c1");
  });

  it("every category is read across all pages", async () => {
    mockGet
      .mockResolvedValueOnce({
        data: [{ id: "c1" }],
        meta: { pagination: { page: 1, page_size: 100, total_count: 2, total_pages: 2 } },
      })
      .mockResolvedValueOnce({
        data: [{ id: "c2" }],
        meta: { pagination: { page: 2, page_size: 100, total_count: 2, total_pages: 2 } },
      });
    const { BookCategoriesService } = await import("../categories");

    await expect(BookCategoriesService.fetchAllCategories()).resolves.toEqual([
      { id: "c1" },
      { id: "c2" },
    ]);
    expect(mockGet).toHaveBeenLastCalledWith(
      "/book-categories",
      expect.objectContaining({ query: { page: 2, page_size: 100, ordering: "name" } }),
    );
  });

  it("settings are read and patched at one path", async () => {
    const { LibrarySettingsService } = await import("../settings");

    await LibrarySettingsService.fetchSettings();
    await LibrarySettingsService.updateSettings({ grace_days: 2 });

    expect(mockGet).toHaveBeenCalledWith("/library-settings");
    expect(mockPatch).toHaveBeenCalledWith("/library-settings", { grace_days: 2 });
  });
});
