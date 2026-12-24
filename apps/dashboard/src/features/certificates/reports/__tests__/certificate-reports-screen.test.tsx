import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import {
  asUser,
  button,
  fetchCurrentUser,
  renderScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import { ApiError, Services, type CertificateReportKind } from "@/services";
import {
  issuanceRow,
  pendingRow,
  REPORT_JOB_ID,
  reportJob,
  revocationRow,
  templateUsageRow,
} from "@/services/modules/certificate-reports/__tests__/certificate-reports-fixtures";
import { urlParam } from "@/test-fixtures/list-screen";
import { renderWithProviders, setUrl } from "@/test-utils";

import { CertificateReportsScreen } from "../certificate-reports-screen";
import {
  APPROVE,
  DATES,
  EXPORT,
  exportReport,
  fetchJob,
  fetchReportUrl,
  fetchSchoolSettings,
  openReport,
  reportUrl,
  REVOCATIONS,
  runReport,
  stubReports,
} from "./certificate-reports-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>(
      "../../templates/__tests__/certificates-services-mock",
    )
    .certificatesServicesMock(),
);

const mockedRouter = () =>
  jest.requireMock<{ useRouter: () => { push: jest.Mock } }>("next/navigation").useRouter();
const tabNames = () => screen.getAllByRole("tab").map((tab) => tab.textContent);

beforeEach(() => {
  stubReports();
});
afterEach(() => {
  jest.useRealTimers();
});

describe("running a report", () => {
  it("waits for Run report, then runs the 30 days up to today at the school", async () => {
    // 1 am on the 21st in Karachi, still the 20th in UTC.
    jest.useFakeTimers({ advanceTimers: true, now: new Date("2026-12-20T20:00:00Z") });
    const user = await openReport("issuance");
    expect(await screen.findByText("Run a report")).toBeInTheDocument();
    expect(runReport).not.toHaveBeenCalled();

    await user.click(button("Run report"));

    expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
    expect(runReport).toHaveBeenCalledWith(
      expect.objectContaining({ startDate: "2026-11-22", endDate: "2026-12-21" }),
    );
    expect([urlParam("from"), urlParam("to")]).toEqual(["2026-11-22", "2026-12-21"]);
  });

  it("asks for nothing until the school's day is known", async () => {
    setUrl(reportUrl("issuance", DATES));
    fetchSchoolSettings.mockReturnValue(new Promise(() => {}));
    await openReport("issuance");

    expect(screen.getByText("Running the report")).toBeInTheDocument();
    expect(runReport).not.toHaveBeenCalled();
  });

  it("runs a link that names its dates on arrival", async () => {
    setUrl(reportUrl("revocations", DATES));
    runReport.mockResolvedValue({ kind: "revocations", rows: [revocationRow()] });
    await openReport("revocations");

    expect(await screen.findByText("Printed with the wrong class.")).toBeInTheDocument();
    expect(runReport).toHaveBeenCalledWith({
      kind: "revocations",
      startDate: "2026-12-01",
      endDate: "2026-12-21",
    });
  });

  it("shows what waits for approval at once, with no dates to choose", async () => {
    runReport.mockResolvedValue({ kind: "pending-ageing", rows: [pendingRow()] });
    const user = await openReport("pending-ageing");

    expect(await screen.findByText("Hamza Ali")).toBeInTheDocument();
    expect(runReport).toHaveBeenCalledWith({ kind: "pending-ageing" });
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();

    await user.click(button("Run report"));

    await waitFor(() => {
      expect(runReport).toHaveBeenCalledTimes(2);
    });
    expect(urlParam("from")).toBeNull();
  });

  it("says the report runs while it does", async () => {
    setUrl(reportUrl("issuance", DATES));
    runReport.mockReturnValue(new Promise(() => {}));
    await openReport("issuance");

    expect(await screen.findByRole("button", { name: "Running the report" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Running the report");
  });

  it("says why a range can't run, and sends nothing", async () => {
    setUrl(reportUrl("issuance", "from=2025-01-01&to=2026-12-21"));
    await openReport("issuance");

    expect(await screen.findByText("Choose a period of 366 days or fewer.")).toBeInTheDocument();
    expect(button("Run report")).toBeDisabled();
    expect(runReport).not.toHaveBeenCalled();
  });

  it("says the results are out of date once a filter changes", async () => {
    setUrl(reportUrl("issuance", DATES));
    const user = await openReport("issuance");
    await screen.findByText("Ayesha Khan");

    await user.click(screen.getByRole("combobox", { name: "Category" }));
    await user.click(await screen.findByRole("option", { name: "Transfer certificate" }));

    expect(screen.getByText(/The filters have changed/)).toBeInTheDocument();
    expect(runReport).toHaveBeenCalledTimes(1);

    await user.click(button("Run report"));

    await waitFor(() => {
      expect(runReport).toHaveBeenLastCalledWith(
        expect.objectContaining({ category: "transfer_certificate" }),
      );
    });
    expect(screen.queryByText(/The filters have changed/)).not.toBeInTheDocument();
  });

  it("shows the server's reason for refusing, and runs again on request", async () => {
    setUrl(reportUrl("issuance", DATES));
    runReport.mockRejectedValueOnce(
      new ApiError({
        code: "validation_error",
        message: "The request is invalid.",
        status: 400,
        url: "/certificate-reports/issuance",
        details: [{ field: "end_date", issue: "The range may span at most 366 days." }],
      }),
    );
    const user = await openReport("issuance");
    expect(await screen.findByText("The range may span at most 366 days.")).toBeInTheDocument();

    await user.click(button("Try again"));

    expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
  });

  it("has a sentence of its own for a report that fails without a reason", async () => {
    setUrl(reportUrl("issuance", DATES));
    runReport.mockRejectedValue(new Error("offline"));
    await openReport("issuance");

    expect(await screen.findByText("The report couldn't be run.")).toBeInTheDocument();
  });
});

describe("the rows", () => {
  it.each([
    [
      "issuance",
      [issuanceRow({ is_duplicate: true, status: "revoked" }), issuanceRow({ issued_by: null })],
      ["CHR/2026-27/00042", "Character certificate", "Sana Malik", "Revoked", "Duplicate", "—"],
    ],
    [
      "pending-ageing",
      [pendingRow()],
      ["Good character", "Hamza Ali", "1 of 2", "December 10th, 2026", "11"],
    ],
    [
      "revocations",
      [revocationRow()],
      ["Bilal Ahmed", "December 15th, 2026", "Omar Raza", "Printed with the wrong class."],
    ],
    ["template-usage", [templateUsageRow()], ["Good character", "CHAR", "3", "14", "9"]],
  ] as const)("of the %s report show what the server sent", async (kind, rows, cells) => {
    setUrl(reportUrl(kind, DATES));
    runReport.mockResolvedValue({ kind, rows: [...rows] } as Awaited<ReturnType<typeof runReport>>);
    await openReport(kind);

    const table = within(await screen.findByRole("table"));
    for (const cell of cells) expect(table.getAllByText(cell).length).toBeGreaterThan(0);
  });

  it.each([
    ["issuance", "No certificate was issued that matches these filters."],
    ["pending-ageing", "No document is waiting for approval."],
    ["revocations", "No certificate was revoked in this period."],
    ["template-usage", "No template was used in this period."],
  ] satisfies [CertificateReportKind, string][])(
    "of an empty %s report say so",
    async (kind, sentence) => {
      setUrl(reportUrl(kind, DATES));
      runReport.mockResolvedValue({ kind, rows: [] });
      await openReport(kind);

      expect(await screen.findByText(sentence)).toBeInTheDocument();
    },
  );
});

describe("who may see which report", () => {
  it("gives a school owner the revocations without any other certificates request", async () => {
    asUser([REVOCATIONS]);
    setUrl(reportUrl("revocations", DATES));
    runReport.mockResolvedValue({ kind: "revocations", rows: [revocationRow()] });
    await openReport("revocations");

    expect(await screen.findByText("Bilal Ahmed")).toBeInTheDocument();
    expect(tabNames()).toEqual(["Revoked certificates"]);
    expect(button("Export CSV")).toBeEnabled();
    const others = [
      Services.certificates,
      Services.certificateDocuments,
      Services.certificateRegistry,
    ].flatMap((domain) => Object.values<unknown>(domain));
    for (const request of others) expect(request).not.toHaveBeenCalled();
  });

  it.each([
    [[EXPORT], ["Issued certificates", "Template usage"]],
    [[APPROVE], ["Waiting for approval"]],
  ])("offers a holder of %s only its reports", async (keys, tabs) => {
    asUser(keys);
    await openReport(keys[0] === EXPORT ? "template-usage" : "pending-ageing");

    expect(tabNames()).toEqual(tabs);
  });

  it("asks for nothing on a report the viewer holds no key for", async () => {
    asUser([REVOCATIONS]);
    setUrl(reportUrl("issuance", DATES));
    await openReport("issuance");

    expect(screen.getByText("You do not have permission to do that.")).toBeInTheDocument();
    expect(runReport).not.toHaveBeenCalled();
  });

  it("says so when the viewer's permissions can't be read", async () => {
    fetchCurrentUser.mockRejectedValue(new Error("offline"));
    setUrl(reportUrl("issuance", DATES));
    renderWithProviders(<CertificateReportsScreen kind="issuance" />);

    expect(await screen.findByText(/permissions couldn't be loaded/i)).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(runReport).not.toHaveBeenCalled();
  });

  it("keeps the dates on another tab and drops the issuance filters", async () => {
    setUrl(reportUrl("issuance", `${DATES}&type=bonafide&page=2`));
    const user = await openReport("issuance");

    await user.click(screen.getByRole("tab", { name: "Template usage" }));

    expect(mockedRouter().push).toHaveBeenCalledWith(reportUrl("template-usage", DATES));
  });
});

describe("the file", () => {
  let click: jest.SpyInstance;
  beforeEach(() => {
    click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });
  afterEach(() => {
    click.mockRestore();
  });

  it("exports the report on screen and fetches it from the report's own route", async () => {
    setUrl(reportUrl("issuance", DATES));
    exportReport.mockResolvedValue({ jobId: REPORT_JOB_ID });
    const user = await openReport("issuance");

    await user.click(await screen.findByRole("button", { name: "Export XLSX" }));

    await waitFor(() => {
      expect(click).toHaveBeenCalled();
    });
    expect(exportReport).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "issuance", startDate: "2026-12-01", endDate: "2026-12-21" }),
      "xlsx",
    );
    expect(fetchReportUrl).toHaveBeenCalledWith("issuance", REPORT_JOB_ID);
  });

  it("says an export failed without its raw error", async () => {
    setUrl(reportUrl("issuance", DATES));
    exportReport.mockResolvedValue({ jobId: REPORT_JOB_ID });
    fetchJob.mockResolvedValue(reportJob("failed"));
    const user = await openReport("issuance");

    await user.click(await screen.findByRole("button", { name: "Export PDF" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalled();
    });
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining("Traceback"));
    expect(click).not.toHaveBeenCalled();
  });

  it("offers a report too large to show as a file, from the same route", async () => {
    setUrl(reportUrl("revocations", DATES));
    runReport.mockResolvedValue({ jobId: REPORT_JOB_ID });
    const user = await renderScreen(<CertificateReportsScreen kind="revocations" />);
    expect(await screen.findByText(/more than 2,000 rows/)).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "Download CSV" }));

    await waitFor(() => {
      expect(click).toHaveBeenCalled();
    });
    expect(fetchReportUrl).toHaveBeenCalledWith("revocations", REPORT_JOB_ID);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
