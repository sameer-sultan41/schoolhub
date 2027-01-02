import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";

import { downloadFile } from "@/lib/helpers";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders } from "@/test-utils";

import { PaymentsHome } from "@/features/fees/payments/payments-home";
import {
  asUser,
  CLASS_ID,
  cursorPage,
  fetchJob,
  fetchSections,
  fetchVoucherRunDownloadUrl,
  fetchVoucherRunPeriods,
  INVOICE_ID,
  issueVoucherRun,
  listVouchers,
  PAYMENTS_VIEW_PERMISSIONS,
  ruleViolation,
  SESSION_ID,
  stubFeesServices,
  voucherRecord,
} from "./fees-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/lib/helpers", () => ({
  ...jest.requireActual<Record<string, unknown>>("@/lib/helpers"),
  downloadFile: jest.fn(),
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ feesServicesMock: () => unknown }>("./fees-services-mock")
    .feesServicesMock(),
);

const COLLECTOR: PermissionKey[] = [
  ...PAYMENTS_VIEW_PERMISSIONS,
  "fees.payment.collect",
  "school.academic-session.view",
  "school.class.view",
  "school.section.view",
];
const SECTION_ID = "12121212-1212-4121-8121-121212121212";
const PRINT = { name: "Print vouchers" } as const;
const PERIOD_OPTION = "2026-10 (3 invoices)";

function job(overrides: Partial<BackgroundJobRecord> = {}): BackgroundJobRecord {
  return {
    id: "job-1",
    job_type: "fees.voucher-run",
    created_at: "2026-12-20T09:00:00Z",
    started_at: "2026-12-20T09:00:01Z",
    status: "succeeded",
    progress: 100,
    result: {
      result_file_id: "file-1",
      issued: 2,
      reprinted: 1,
      skipped: 0,
      skipped_invoices: [],
    },
    error: null,
    ...overrides,
  };
}

async function renderVouchers(keys: PermissionKey[] = COLLECTOR) {
  asUser(...keys);
  renderWithProviders(
    <>
      <UserLoaded />
      <PaymentsHome />
    </>,
  );
  await screen.findByText(USER_LOADED);
  await screen.findByText("1234567890");
  return userEvent.setup();
}

type User = ReturnType<typeof userEvent.setup>;

async function openForm(user: User) {
  await user.click(screen.getByRole("button", PRINT));
  return screen.findByRole("dialog", PRINT);
}

async function choose(user: User, dialog: HTMLElement, field: string, option: string) {
  const select = within(dialog).getByRole("combobox", { name: field });
  await waitFor(() => {
    expect(select).toBeEnabled();
  });
  await user.click(select);
  await user.click(await screen.findByRole("option", { name: option }));
}

/** Picks the period and submits: the run's dialog then takes the form's place. */
async function printPeriod(user: User) {
  const dialog = await openForm(user);
  await choose(user, dialog, "Billing period", PERIOD_OPTION);
  await user.click(within(dialog).getByRole("button", PRINT));
}

describe("print a period's vouchers", () => {
  beforeEach(() => {
    stubFeesServices("/fees/payments?tab=vouchers");
    listVouchers.mockResolvedValue(cursorPage([voucherRecord()]));
    fetchVoucherRunPeriods.mockResolvedValue([
      { period_label: "2026-10", charges_only: false, invoice_count: 3 },
    ]);
    fetchSections.mockResolvedValue([{ id: SECTION_ID, name: "Blue", campus_id: "campus-1" }]);
    issueVoucherRun.mockResolvedValue({ jobId: "job-1" });
    fetchVoucherRunDownloadUrl.mockResolvedValue("https://storage.test/vouchers");
    fetchJob.mockResolvedValue(job());
  });

  it("is not offered without fees.payment.collect", async () => {
    await renderVouchers(PAYMENTS_VIEW_PERMISSIONS);

    expect(screen.queryByRole("button", PRINT)).not.toBeInTheDocument();
  });

  it("sends the session, period, provider, class, section and validity picked", async () => {
    const user = await renderVouchers();
    const dialog = await openForm(user);

    await choose(user, dialog, "Billing period", PERIOD_OPTION);
    await choose(user, dialog, "Class", "Grade 1");
    await choose(user, dialog, "Section", "Blue");
    await user.type(within(dialog).getByRole("textbox"), "20");
    await user.click(within(dialog).getByRole("button", PRINT));

    await waitFor(() => {
      expect(issueVoucherRun).toHaveBeenCalledWith(
        {
          academicSessionId: SESSION_ID,
          periodLabel: "2026-10",
          provider: "bank_branch",
          classId: CLASS_ID,
          sectionId: SECTION_ID,
          validityDays: 20,
        },
        expect.any(String),
      );
    });
    expect(fetchVoucherRunPeriods).toHaveBeenCalledWith(SESSION_ID);
  });

  it.each([
    ["Made with Bill now (80 invoices)", null],
    ["charges (1 invoice)", "charges"],
  ])("%s is its own choice, and asks for the label %s", async (option, periodLabel) => {
    fetchVoucherRunPeriods.mockResolvedValue([
      { period_label: "charges", charges_only: false, invoice_count: 1 },
      { period_label: null, charges_only: true, invoice_count: 80 },
    ]);
    const user = await renderVouchers();
    const dialog = await openForm(user);

    await choose(user, dialog, "Billing period", option);
    await user.click(within(dialog).getByRole("button", PRINT));

    await waitFor(() => {
      expect(issueVoucherRun).toHaveBeenCalledWith(
        expect.objectContaining({ periodLabel }),
        expect.any(String),
      );
    });
  });

  it("needs a period before it asks the server", async () => {
    const user = await renderVouchers();
    const dialog = await openForm(user);

    await user.click(within(dialog).getByRole("button", PRINT));

    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(issueVoucherRun).not.toHaveBeenCalled();
  });

  it("downloads the PDF, shows the counts and reloads the list", async () => {
    const user = await renderVouchers();
    const reads = listVouchers.mock.calls.length;

    await printPeriod(user);

    expect(await screen.findByText("2 new vouchers issued")).toBeInTheDocument();
    expect(screen.getByText("1 open voucher printed again")).toBeInTheDocument();
    expect(screen.getByText("0 invoices skipped")).toBeInTheDocument();
    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledWith(
        "https://storage.test/vouchers",
        expect.any(String),
      );
    });
    expect(fetchVoucherRunDownloadUrl).toHaveBeenCalledWith("job-1");
    await waitFor(() => {
      expect(listVouchers.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it("links each skipped invoice with its reason, and counts those not listed", async () => {
    fetchJob.mockResolvedValue(
      job({
        result: {
          result_file_id: "file-1",
          issued: 1,
          reprinted: 0,
          skipped: 4,
          skipped_invoices: [
            {
              invoice_id: INVOICE_ID,
              invoice_no: "INV-2026-0009",
              reason: "open_for_another_amount",
              consumer_number: "BAN2026000901",
            },
          ],
        },
      }),
    );
    const user = await renderVouchers();

    await printPeriod(user);

    const link = await screen.findByRole("link", { name: "INV-2026-0009" });
    expect(link).toHaveAttribute("href", `/fees/invoices/${INVOICE_ID}`);
    expect(
      screen.getByText(/Void it, then run this again\. Voucher BAN2026000901\./),
    ).toBeVisible();
    expect(screen.getByText("and 3 more")).toBeInTheDocument();
  });

  it("says there was nothing to print, not that it failed", async () => {
    fetchJob.mockResolvedValue(
      job({
        result: {
          result_file_id: null,
          issued: 0,
          reprinted: 0,
          skipped: 1,
          skipped_invoices: [],
        },
      }),
    );
    const user = await renderVouchers();

    await printPeriod(user);

    expect(await screen.findByText("There was no voucher to print.")).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it("keeps the counts of a run that stopped, and never shows the job's own error", async () => {
    fetchJob.mockResolvedValue(
      job({
        status: "failed",
        error: "RAW SERVER TEXT",
        result: {
          result_file_id: null,
          issued: 3,
          reprinted: 0,
          skipped: 0,
          skipped_invoices: [],
        },
      }),
    );
    const user = await renderVouchers();

    await printPeriod(user);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "print the same choice again to get them all",
    );
    expect(screen.getByText("3 new vouchers issued")).toBeInTheDocument();
    expect(screen.queryByText(/RAW SERVER TEXT/)).not.toBeInTheDocument();
  });

  it("follows the run from another tab, and its result can be opened again", async () => {
    let finish: (finished: BackgroundJobRecord) => void = () => undefined;
    fetchJob.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const user = await renderVouchers();
    await printPeriod(user);
    await screen.findByText("Printing vouchers, 0% done");
    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(screen.getByRole("tab", { name: "Receipts" }));

    finish(job());

    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledTimes(1);
    });
    await user.click(screen.getByRole("tab", { name: "Vouchers" }));
    await user.click(await screen.findByRole("button", { name: "Last print result" }));
    expect(await screen.findByText("2 new vouchers issued")).toBeInTheDocument();
  });

  it("explains the limit in the form when the period has too many invoices", async () => {
    issueVoucherRun.mockRejectedValue(
      new ApiError({
        status: 422,
        code: "domain_rule_violation",
        message: "server text",
        url: "/vouchers:issue-run",
        details: [{ field: "class_id", issue: "server text" }],
        meta: { invoice_count: 812, invoice_limit: 500 },
      }),
    );
    const user = await renderVouchers();

    await printPeriod(user);

    expect(
      await screen.findByText(
        "This covers 812 invoices, and one run prints at most 500. Choose a class or a section.",
      ),
    ).toBeInTheDocument();
    expect(fetchJob).not.toHaveBeenCalled();
  });

  it("shows a refused period under its field, and retries with the same key", async () => {
    issueVoucherRun.mockRejectedValueOnce(ruleViolation("period_label", "Nothing to collect."));
    const user = await renderVouchers();

    await printPeriod(user);
    const dialog = screen.getByRole("dialog", PRINT);
    expect(await within(dialog).findByText("Nothing to collect.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", PRINT));

    expect(await screen.findByText("2 new vouchers issued")).toBeInTheDocument();
    const keys = issueVoucherRun.mock.calls.map(([, key]) => key);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });
});
