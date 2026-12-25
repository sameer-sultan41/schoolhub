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

const PAGINATION = { page: 1, page_size: 10, total_count: 1, total_pages: 1 };
const JOB = { data: { job_id: "j1", status: "queued" }, status: 202 };

/** The jobs, the merge, the AI search, stock audits and reports: each call's path and body. */
describe("library operations services", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset().mockResolvedValue({ data: [], meta: { pagination: PAGINATION } });
    mockPost.mockReset().mockResolvedValue(JOB);
  });

  it("an import sends the file as form data", async () => {
    const { BookTitlesService } = await import("../titles");
    const file = new File(["title,authors"], "titles.csv");

    await expect(BookTitlesService.triggerTitleImport(file)).resolves.toEqual({ jobId: "j1" });

    const [path, body] = mockPost.mock.calls[0] as [string, FormData];
    expect(path).toBe("/book-titles:import");
    expect(body.get("file")).toBe(file);
  });

  it("a catalogue export sends the list's filters under the API's names", async () => {
    const { BookTitlesService } = await import("../titles");

    await BookTitlesService.triggerTitleExport({
      search: "pride",
      categoryId: "c1",
      available: false,
      format: "xlsx",
    });

    expect(mockPost).toHaveBeenCalledWith("/book-titles:export", {
      search: "pride",
      category_id: "c1",
      available: false,
      format: "xlsx",
    });
  });

  it("a finished file is linked through the library's own download route", async () => {
    const { BookTitlesService } = await import("../titles");
    const { BookCopiesService } = await import("../copies");
    mockPost.mockResolvedValue({ data: { download_url: "https://files.test/x" } });

    await expect(BookTitlesService.fetchExportUrl("j1")).resolves.toBe("https://files.test/x");
    await expect(BookCopiesService.fetchLabelsUrl("j2")).resolves.toBe("https://files.test/x");

    expect(mockPost.mock.calls).toEqual([
      ["/library-exports/j1:download"],
      ["/library-exports/j2:download"],
    ]);
  });

  it("labels send the copies' ids", async () => {
    const { BookCopiesService } = await import("../copies");

    await expect(BookCopiesService.triggerCopyLabels(["k1", "k2"])).resolves.toEqual({
      jobId: "j1",
    });

    expect(mockPost).toHaveBeenCalledWith("/book-copies:labels", { copy_ids: ["k1", "k2"] });
  });

  it("a merge is posted on the title that is kept, with the other in the body", async () => {
    const { BookTitlesService } = await import("../titles");

    await BookTitlesService.mergeTitle("kept", "gone");

    expect(mockPost).toHaveBeenCalledWith("/book-titles/kept:merge", { source_id: "gone" });
  });

  it("an answer carries its filters, total and notices", async () => {
    const { BookTitlesService } = await import("../titles");
    const filters = { search: "space", category_id: null, language: null, available: true };
    mockPost.mockResolvedValue({
      data: { interpreted_filters: filters, results: [{ id: "t1" }], used_fallback: true },
      meta: { total_count: 40, budget_warning: true },
    });

    await expect(BookTitlesService.askTitles("books on space")).resolves.toEqual({
      filters,
      results: [{ id: "t1" }],
      totalCount: 40,
      usedFallback: true,
      budgetWarning: true,
    });
    expect(mockPost).toHaveBeenCalledWith("/book-titles:ask", { question: "books on space" });
  });

  it("audits are listed, started, read and closed at their own paths", async () => {
    const { StockAuditsService } = await import("../stock-audits");
    const close = { mark_lost_ids: ["k1"], mark_withdrawn_ids: [] };

    await StockAuditsService.fetchAuditPage({ status: "open", campusId: "m1", page: 2 });
    await StockAuditsService.fetchAudit("a1");
    await StockAuditsService.startAudit({ campus_id: "m1", book_category_id: null });
    await StockAuditsService.closeAudit("a1", close);

    expect(mockGet).toHaveBeenNthCalledWith(
      1,
      "/stock-audits",
      expect.objectContaining({
        query: expect.objectContaining({ status: "open", campus_id: "m1", page: 2 }) as unknown,
      }),
    );
    expect(mockGet).toHaveBeenNthCalledWith(2, "/stock-audits/a1");
    expect(mockPost).toHaveBeenNthCalledWith(1, "/stock-audits", {
      campus_id: "m1",
      book_category_id: null,
    });
    expect(mockPost).toHaveBeenNthCalledWith(2, "/stock-audits/a1:close", close);
  });

  it("a scan is new on a 201 and a repeat on a 200", async () => {
    const { StockAuditsService } = await import("../stock-audits");
    mockPost.mockResolvedValueOnce({ data: { id: "s1" }, status: 201 });
    mockPost.mockResolvedValueOnce({ data: { id: "s1" }, status: 200 });

    await expect(StockAuditsService.scanCopy("a1", "LIB-1")).resolves.toEqual({
      scan: { id: "s1" },
      isRepeat: false,
    });
    await expect(StockAuditsService.scanCopy("a1", "LIB-1")).resolves.toMatchObject({
      isRepeat: true,
    });
    expect(mockPost).toHaveBeenCalledWith("/stock-audits/a1:scan", { code: "LIB-1" });
  });

  it("differences keep the size of every list", async () => {
    const { StockAuditsService } = await import("../stock-audits");
    const counts = { missing: 4, unexpected: 1, on_loan: 2 };
    mockGet.mockResolvedValue({ data: [{ id: "k1" }], meta: { pagination: PAGINATION, counts } });

    await expect(
      StockAuditsService.fetchDifferences("a1", { kind: "missing", page: 1, pageSize: 10 }),
    ).resolves.toEqual({
      kind: "missing",
      items: [{ id: "k1" }],
      pagination: PAGINATION,
      counts,
    });
    expect(mockGet).toHaveBeenCalledWith("/stock-audits/a1/differences", {
      query: { kind: "missing", page: 1, page_size: 10 },
    });
  });

  it("a report is read one page at a time and exported with the same filters", async () => {
    const { LibraryReportsService } = await import("../reports");
    const totals = { overdue_loans: 1 };
    mockGet.mockResolvedValue({
      data: { rows: [{ book_title: "Emma" }], totals },
      meta: { pagination: PAGINATION },
    });
    const query = { kind: "overdue", campusId: "m1", memberType: "staff" } as const;

    await expect(
      LibraryReportsService.fetchReport(query, { page: 2, pageSize: 10 }),
    ).resolves.toEqual({
      kind: "overdue",
      rows: [{ book_title: "Emma" }],
      totals,
      pagination: PAGINATION,
    });
    await LibraryReportsService.exportReport(query, "csv");

    expect(mockGet).toHaveBeenCalledWith("/library-reports/overdue", {
      query: { campus_id: "m1", member_type: "staff", page: 2, page_size: 10 },
    });
    expect(mockPost).toHaveBeenCalledWith("/library-reports/overdue:export", {
      campus_id: "m1",
      member_type: "staff",
      format: "csv",
    });
  });
});
