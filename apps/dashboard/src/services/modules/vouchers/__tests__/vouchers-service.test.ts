import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockDownloadBlob = jest.fn();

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
      downloadBlob: mockDownloadBlob,
    })),
  };
});

describe("vouchers-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
    mockDownloadBlob.mockReset();
  });

  it("listVouchers GETs the list path with only the filters given", async () => {
    const { listVouchers } = await import("../vouchers-service");
    mockGet.mockResolvedValue({
      data: [],
      meta: { pagination: { next_cursor: null, previous_cursor: null, page_size: 20 } },
    });

    await listVouchers({ student: "s1", status: "issued", pageSize: 100 });

    expect(mockGet).toHaveBeenCalledWith(
      "/vouchers",
      expect.objectContaining({ query: { student: "s1", status: "issued", page_size: 100 } }),
    );
  });

  it("downloadVoucher streams the PDF of the voucher", async () => {
    const { downloadVoucher } = await import("../vouchers-service");
    const blob = new Blob(["x"]);
    mockDownloadBlob.mockResolvedValue(blob);

    await expect(downloadVoucher("v1")).resolves.toBe(blob);
    expect(mockDownloadBlob).toHaveBeenCalledWith("/vouchers/v1/download", {
      query: { format: "pdf" },
    });
  });

  it("listVouchers sends the provider and sort under the API's names", async () => {
    const { listVouchers } = await import("../vouchers-service");
    mockGet.mockResolvedValue({
      data: [],
      meta: { pagination: { next_cursor: null, previous_cursor: null, page_size: 25 } },
    });

    await listVouchers({ provider: "easypaisa", ordering: "-due_date" });

    expect(mockGet).toHaveBeenCalledWith(
      "/vouchers",
      expect.objectContaining({
        query: { provider: "easypaisa", ordering: "-due_date", page_size: 25 },
      }),
    );
  });

  it("issueVoucher POSTs to the invoice's vouchers path with the provider and validity", async () => {
    const { issueVoucher } = await import("../vouchers-service");
    mockPost.mockResolvedValue({ data: { id: "v1", consumer_number: "123" } });

    const voucher = await issueVoucher("i1", { provider: "jazzcash", validityDays: 30 });

    expect(voucher).toEqual({ id: "v1", consumer_number: "123" });
    expect(mockPost).toHaveBeenCalledWith("/fee-invoices/i1/vouchers", {
      provider: "jazzcash",
      validity_days: 30,
    });
  });

  it("issueVoucher leaves the validity out when none is given", async () => {
    const { issueVoucher } = await import("../vouchers-service");
    mockPost.mockResolvedValue({ data: { id: "v1" } });

    await issueVoucher("i1", { provider: "bank_branch", validityDays: null });

    expect(mockPost).toHaveBeenCalledWith("/fee-invoices/i1/vouchers", {
      provider: "bank_branch",
    });
  });

  it("voidVoucher POSTs the colon-action with the reason", async () => {
    const { voidVoucher } = await import("../vouchers-service");
    mockPost.mockResolvedValue({ data: { id: "v1", status: "void" } });

    await expect(voidVoucher("v1", "Wrong family")).resolves.toEqual({ id: "v1", status: "void" });
    expect(mockPost).toHaveBeenCalledWith("/vouchers/v1:void", { reason: "Wrong family" });
  });

  it("issueVoucherRun POSTs the period with its key, and the class and section only when picked", async () => {
    const { issueVoucherRun } = await import("../vouchers-service");
    mockPost.mockResolvedValue({ data: { job_id: "j1", status: "queued" } });
    const period = {
      academicSessionId: "s1",
      periodLabel: "2026-10",
      provider: "jazzcash",
    } as const;

    await expect(
      issueVoucherRun({ ...period, classId: null, sectionId: null }, "key-1"),
    ).resolves.toEqual({ jobId: "j1" });
    await issueVoucherRun({ ...period, classId: "c1", sectionId: "x1", validityDays: 9 }, "key-2");

    const body = { academic_session_id: "s1", period_label: "2026-10", provider: "jazzcash" };
    expect(mockPost.mock.calls).toEqual([
      ["/vouchers:issue-run", body, { idempotencyKey: "key-1" }],
      [
        "/vouchers:issue-run",
        { ...body, class_id: "c1", section_id: "x1", validity_days: 9 },
        { idempotencyKey: "key-2" },
      ],
    ]);
  });

  it("issueVoucherRun asks for the charges, and sends no label, when there is no period", async () => {
    const { issueVoucherRun } = await import("../vouchers-service");
    mockPost.mockResolvedValue({ data: { job_id: "j1", status: "queued" } });

    await issueVoucherRun(
      {
        academicSessionId: "s1",
        periodLabel: null,
        provider: "jazzcash",
        classId: null,
        sectionId: null,
      },
      "key-1",
    );

    expect(mockPost).toHaveBeenCalledWith(
      "/vouchers:issue-run",
      { academic_session_id: "s1", charges_only: true, provider: "jazzcash" },
      { idempotencyKey: "key-1" },
    );
  });

  it("fetchVoucherRunPeriods GETs the session's periods", async () => {
    const { fetchVoucherRunPeriods } = await import("../vouchers-service");
    mockGet.mockResolvedValue({
      data: [{ period_label: "2026-10", charges_only: false, invoice_count: 3 }],
    });

    await expect(fetchVoucherRunPeriods("s1")).resolves.toHaveLength(1);
    expect(mockGet).toHaveBeenCalledWith("/voucher-run-periods", {
      query: { academic_session_id: "s1" },
    });
  });

  it("fetchVoucherRunDownloadUrl asks the run's own route for the link", async () => {
    const { fetchVoucherRunDownloadUrl } = await import("../vouchers-service");
    mockPost.mockResolvedValue({ data: { download_url: "https://storage.test/v" } });

    await expect(fetchVoucherRunDownloadUrl("j1")).resolves.toBe("https://storage.test/v");
    expect(mockPost.mock.calls[0]?.[0]).toBe("/voucher-runs/j1:download");
  });
});
