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

/** One file for the library's thin services: each call's method, path and body. */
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

  it("member page and lookup send the exact number; members are added and changed", async () => {
    const { LibraryMembersService } = await import("../members");

    await LibraryMembersService.fetchMemberPage({ search: "ayesha", memberType: "student" });
    await expect(LibraryMembersService.findMemberByNumber("MEM-000001")).resolves.toEqual({
      id: "x1",
    });
    await LibraryMembersService.createMember({ member_type: "student", student_id: "s1" });
    await LibraryMembersService.updateMember("m1", { status: "suspended" });

    expect(mockGet).toHaveBeenNthCalledWith(1, "/library-members", {
      query: { search: "ayesha", member_type: "student", page_size: 25 },
    });
    expect(mockGet).toHaveBeenNthCalledWith(2, "/library-members", {
      query: { member_no: "MEM-000001", page_size: 1 },
    });
    expect(mockPost).toHaveBeenCalledWith("/library-members", {
      member_type: "student",
      student_id: "s1",
    });
    expect(mockPatch).toHaveBeenCalledWith("/library-members/m1", { status: "suspended" });
  });

  it("a scan that matches nothing is null, for a member, a copy and a loan alike", async () => {
    mockGet.mockResolvedValue({ ...PAGE, data: [] });
    const { LibraryMembersService } = await import("../members");
    const { BookCopiesService } = await import("../copies");
    const { BookIssuesService } = await import("../issues");

    await expect(LibraryMembersService.findMemberByNumber("MEM-9")).resolves.toBeNull();
    await expect(BookCopiesService.findCopyByCode("ACC-9")).resolves.toBeNull();
    await expect(BookIssuesService.fetchOpenLoan("k1")).resolves.toBeNull();
    expect(mockGet).toHaveBeenCalledWith("/book-copies", {
      query: { code: "ACC-9", page_size: 1 },
    });
  });

  it("a copy's open loan is found whether it is issued or overdue", async () => {
    mockGet.mockImplementation((_path: string, options: { query: { status: string } }) =>
      Promise.resolve({
        ...PAGE,
        data: options.query.status === "overdue" ? [{ id: "late" }] : [],
      }),
    );
    const { BookIssuesService } = await import("../issues");

    await expect(BookIssuesService.fetchOpenLoan("k1")).resolves.toEqual({ id: "late" });
    for (const status of ["issued", "overdue"]) {
      expect(mockGet).toHaveBeenCalledWith("/book-issues", {
        query: { book_copy_id: "k1", status, page_size: 1 },
      });
    }
  });

  it("a copy is issued with its key, and a due date only together with its reason", async () => {
    const { BookIssuesService } = await import("../issues");

    await BookIssuesService.issueCopy("k1", { memberId: "m1" }, "key-1");
    await BookIssuesService.issueCopy(
      "k1",
      { memberId: "m1", override: { dueOn: "2027-01-31", reason: "Exam project" } },
      "key-2",
    );

    expect(mockPost).toHaveBeenNthCalledWith(
      1,
      "/book-copies/k1:issue",
      { member_id: "m1" },
      { idempotencyKey: "key-1" },
    );
    expect(mockPost).toHaveBeenNthCalledWith(
      2,
      "/book-copies/k1:issue",
      { member_id: "m1", due_on: "2027-01-31", override_reason: "Exam project" },
      { idempotencyKey: "key-2" },
    );
  });

  it("a loan is returned and renewed with a key, and marked lost without one", async () => {
    const { BookIssuesService } = await import("../issues");

    await BookIssuesService.returnLoan("l1", "damaged", "key-1");
    await BookIssuesService.renewLoan("l1", "key-2");
    await BookIssuesService.markLoanLost("l1");

    expect(mockPost).toHaveBeenNthCalledWith(
      1,
      "/book-issues/l1:return",
      { condition: "damaged" },
      { idempotencyKey: "key-1" },
    );
    expect(mockPost).toHaveBeenNthCalledWith(2, "/book-issues/l1:renew", undefined, {
      idempotencyKey: "key-2",
    });
    expect(mockPost).toHaveBeenNthCalledWith(3, "/book-issues/l1:mark-lost");
  });

  it("fines are listed, assessed, changed, waived and posted, the amount always a string", async () => {
    const { LibraryFinesService } = await import("../fines");
    const input = { book_issue_id: "l1", fine_type: "damage", amount: "250.50" } as const;

    await LibraryFinesService.fetchStaffFinePage({ memberId: "m1", fineType: "lost" });
    await LibraryFinesService.assessFine(input);
    await LibraryFinesService.updateFineAmount("f1", "300.00");
    await LibraryFinesService.waiveFine("f1", "First offence");
    await LibraryFinesService.postFine("f1", "key-1");

    expect(mockGet).toHaveBeenCalledWith("/library-fines", {
      query: { member_id: "m1", fine_type: "lost", page_size: 25 },
    });
    expect(mockPost).toHaveBeenNthCalledWith(1, "/library-fines", input);
    expect(mockPatch).toHaveBeenCalledWith("/library-fines/f1", { amount: "300.00" });
    expect(mockPost).toHaveBeenNthCalledWith(2, "/library-fines/f1:waive", {
      reason: "First offence",
    });
    expect(mockPost).toHaveBeenNthCalledWith(3, "/library-fines/f1:post", undefined, {
      idempotencyKey: "key-1",
    });
  });

  it("the portal asks for one student's loans of one status", async () => {
    const { BookIssuesService } = await import("../issues");

    await BookIssuesService.fetchBookIssuePage({
      studentId: "s1",
      status: "overdue",
      ordering: "due_on",
      page: 2,
      pageSize: 100,
    });

    expect(mockGet).toHaveBeenCalledWith("/book-issues", {
      query: { student_id: "s1", status: "overdue", ordering: "due_on", page: 2, page_size: 100 },
    });
  });

  it("the portal asks for one student's fines of one status", async () => {
    const { LibraryFinesService } = await import("../fines");

    await LibraryFinesService.fetchLibraryFinePage({
      studentId: "s1",
      status: "posted",
      page: 1,
      pageSize: 100,
    });

    expect(mockGet).toHaveBeenCalledWith("/library-fines", {
      query: { student_id: "s1", status: "posted", page: 1, page_size: 100 },
    });
  });

  it("the portal asks for one page of the catalogue search", async () => {
    const { LibraryCatalogueService } = await import("../portal-catalogue");

    await LibraryCatalogueService.fetchLibraryCataloguePage({
      search: "atlas",
      page: 2,
      pageSize: 10,
    });

    expect(mockGet).toHaveBeenCalledWith("/library-catalogue", {
      query: { search: "atlas", page: 2, page_size: 10 },
    });
  });

  it("the portal's lists send no filter that was not given, and return rows with their page", async () => {
    const { BookIssuesService } = await import("../issues");
    const { LibraryFinesService } = await import("../fines");
    const { LibraryCatalogueService } = await import("../portal-catalogue");
    const lists = [
      ["/book-issues", BookIssuesService.fetchBookIssuePage],
      ["/library-fines", LibraryFinesService.fetchLibraryFinePage],
      ["/library-catalogue", LibraryCatalogueService.fetchLibraryCataloguePage],
    ] as const;

    for (const [path, fetchList] of lists) {
      const page = await fetchList({});
      expect(mockGet).toHaveBeenLastCalledWith(path, { query: { page_size: 25 } });
      expect(page.items).toEqual([{ id: "x1" }]);
      expect(page.pagination).toEqual(PAGE.meta.pagination);
    }
  });
});
