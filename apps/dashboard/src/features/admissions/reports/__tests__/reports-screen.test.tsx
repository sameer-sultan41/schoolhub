import { screen, waitFor } from "@testing-library/react";

import { ApiError } from "@schoolhub/api-client";

import type { AdmissionReportQuery, AdmissionReportRun } from "@/services";
import {
  APPLICATION_REGISTER_ROW,
  CAMPAIGN_PERFORMANCE_ROW,
  FUNNEL_ROW,
  INTERVIEW_OUTCOME_ROW,
  LEAD_PIPELINE_ROW,
  WAITLIST_ROW,
} from "@/services/modules/admissions/reports/__tests__/reports-fixtures";

import {
  asUser,
  CAMPAIGN_ID,
  CLASS_ID,
  EXPORT,
  exportReport,
  fetchCampaignPage,
  fetchExportDownloadUrl,
  fetchFileDownloadUrl,
  fetchJob,
  fetchReport,
  JOB_ID,
  pick,
  REFERENCE_READS,
  renderReports,
  reportJob,
  stubReportsServices,
  tooLarge,
  urlParam,
} from "./reports-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportsServicesMock: () => unknown }>("./reports-services-mock")
    .reportsServicesMock(),
);

interface KindCase {
  kind: AdmissionReportRun["kind"];
  label: string;
  /** Kind-specific URL filters, on top of the shared `campaign`. */
  search: string;
  /** What the report is asked for: the URL's filters the kind takes, and no others. */
  query: AdmissionReportQuery;
  run: AdmissionReportRun;
  /** A cell only this kind's columns show. */
  cell: string;
}

const RANGE = "&from=2027-01-01&to=2027-01-31";
const DATES = { dateFrom: "2027-01-01", dateTo: "2027-01-31" };

const KINDS: KindCase[] = [
  {
    kind: "funnel",
    label: "Funnel",
    search: `&source=website${RANGE}`,
    query: { kind: "funnel", campaignId: CAMPAIGN_ID, source: "website", ...DATES },
    run: { kind: "funnel", rows: [FUNNEL_ROW] },
    cell: "62.5%",
  },
  {
    kind: "campaign-performance",
    label: "Campaign performance",
    search: "&source=referral",
    query: { kind: "campaign-performance", campaignId: CAMPAIGN_ID, source: "referral" },
    run: { kind: "campaign-performance", rows: [CAMPAIGN_PERFORMANCE_ROW] },
    cell: "80%",
  },
  {
    kind: "lead-pipeline",
    label: "Lead pipeline",
    search: "&stage=engaged",
    query: { kind: "lead-pipeline", campaignId: CAMPAIGN_ID, stage: "engaged" },
    run: { kind: "lead-pipeline", rows: [LEAD_PIPELINE_ROW] },
    cell: "Sana Malik",
  },
  {
    kind: "application-register",
    label: "Application register",
    search: `&stage=under_review&class=${CLASS_ID}`,
    query: {
      kind: "application-register",
      campaignId: CAMPAIGN_ID,
      classId: CLASS_ID,
      stage: "under_review",
    },
    run: { kind: "application-register", rows: [APPLICATION_REGISTER_ROW] },
    cell: "APP-2027-0007",
  },
  {
    kind: "interview-outcomes",
    label: "Interview outcomes",
    // The source is not one of this report's filters: it is left out, not sent for a 400.
    search: `&source=website${RANGE}`,
    query: { kind: "interview-outcomes", campaignId: CAMPAIGN_ID, ...DATES },
    run: { kind: "interview-outcomes", rows: [INTERVIEW_OUTCOME_ROW] },
    cell: "Hina Shah",
  },
  {
    kind: "waitlist",
    label: "Waitlist",
    // The waitlist takes no dates and no stage.
    search: `&stage=new${RANGE}`,
    query: { kind: "waitlist", campaignId: CAMPAIGN_ID },
    run: { kind: "waitlist", rows: [WAITLIST_ROW] },
    cell: "Zara Ahmed",
  },
];

describe("Admissions reports screen", () => {
  beforeEach(() => {
    stubReportsServices();
  });

  describe("reports render each kind with filters in URL", () => {
    it.each(KINDS)("$kind", async ({ kind, label, search, query, run, cell }) => {
      stubReportsServices(`/admissions/reports?kind=${kind}&campaign=${CAMPAIGN_ID}${search}`);
      asUser(...REFERENCE_READS);
      fetchReport.mockResolvedValue(run);
      await renderReports();

      expect(await screen.findByRole("table", { name: `${label} report` })).toBeInTheDocument();
      expect(screen.getByText(cell)).toBeInTheDocument();
      expect(fetchReport).toHaveBeenLastCalledWith(query);
      expect(screen.getByRole("combobox", { name: "Report" })).toHaveTextContent(label);
      expect(screen.getByRole("combobox", { name: "Campaign" })).toHaveTextContent(
        "Spring intake 2027",
      );
    });
  });

  it("opens on the funnel, with no filters, for a bare link", async () => {
    fetchReport.mockResolvedValue({ kind: "funnel", rows: [FUNNEL_ROW] });
    await renderReports();

    expect(await screen.findByRole("table", { name: "Funnel report" })).toBeInTheDocument();
    expect(fetchReport).toHaveBeenLastCalledWith({ kind: "funnel" });
    // The campaign picker needs admissions.campaign.view; without it there is no picker and no read.
    expect(screen.queryByRole("combobox", { name: "Campaign" })).not.toBeInTheDocument();
    expect(fetchCampaignPage).not.toHaveBeenCalled();
  });

  it("writes the picked report and its filters to the URL", async () => {
    fetchReport.mockResolvedValue({ kind: "funnel", rows: [FUNNEL_ROW] });
    const user = await renderReports();
    await screen.findByRole("table", { name: "Funnel report" });

    await pick(user, "Report", "Lead pipeline");
    expect(urlParam("kind")).toBe("lead-pipeline");

    await pick(user, "Stage", "Engaged");
    expect(urlParam("stage")).toBe("engaged");
    await waitFor(() => {
      expect(fetchReport).toHaveBeenLastCalledWith({ kind: "lead-pipeline", stage: "engaged" });
    });
  });

  it("drops the filters the new report does not take from the URL", async () => {
    stubReportsServices(
      "/admissions/reports?kind=lead-pipeline&stage=engaged&source=phone&from=2027-01-01",
    );
    fetchReport.mockImplementation((query) =>
      Promise.resolve(
        query.kind === "lead-pipeline"
          ? { kind: "lead-pipeline", rows: [LEAD_PIPELINE_ROW] }
          : { kind: "interview-outcomes", rows: [INTERVIEW_OUTCOME_ROW] },
      ),
    );
    const user = await renderReports();
    await screen.findByRole("table", { name: "Lead pipeline report" });

    await pick(user, "Report", "Interview outcomes");
    await screen.findByRole("table", { name: "Interview outcomes report" });
    expect(urlParam("kind")).toBe("interview-outcomes");
    expect(urlParam("stage")).toBeNull();
    expect(urlParam("source")).toBeNull();
    expect(urlParam("from")).toBe("2027-01-01");
  });

  it("shows the source picker only on a report that takes a source", async () => {
    stubReportsServices("/admissions/reports?kind=waitlist");
    fetchReport.mockResolvedValue({ kind: "waitlist", rows: [WAITLIST_ROW] });
    await renderReports();

    expect(await screen.findByRole("table", { name: "Waitlist report" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Source" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
  });

  it("says the dates are backwards rather than asking for the report", async () => {
    stubReportsServices("/admissions/reports?kind=funnel&from=2027-02-01&to=2027-01-01");
    await renderReports();

    expect(await screen.findByText("These dates can't run")).toBeInTheDocument();
    expect(fetchReport).not.toHaveBeenCalled();
  });

  describe("export requires admissions.report.export", () => {
    it("offers export in each format to a holder of the key", async () => {
      asUser(EXPORT);
      fetchReport.mockResolvedValue({ kind: "funnel", rows: [FUNNEL_ROW] });
      await renderReports();

      expect(await screen.findByRole("table", { name: "Funnel report" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Export CSV" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Export XLSX" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Export PDF" })).toBeInTheDocument();
    });

    it("hides export from a viewer without the key", async () => {
      fetchReport.mockResolvedValue({ kind: "funnel", rows: [FUNNEL_ROW] });
      await renderReports();

      expect(await screen.findByRole("table", { name: "Funnel report" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Export/ })).not.toBeInTheDocument();
    });

    it("exports through the job, then downloads from the admissions export route", async () => {
      stubReportsServices(`/admissions/reports?kind=waitlist&campaign=${CAMPAIGN_ID}`);
      asUser(EXPORT);
      fetchReport.mockResolvedValue({ kind: "waitlist", rows: [WAITLIST_ROW] });
      exportReport.mockResolvedValue({ jobId: JOB_ID });
      fetchJob.mockResolvedValue(reportJob("succeeded"));
      fetchExportDownloadUrl.mockResolvedValue("https://storage.test/admissions-waitlist.csv");
      const clickSpy = jest
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(() => {});
      const user = await renderReports();

      const exportCsv = await screen.findByRole("button", { name: "Export CSV" });
      await waitFor(() => {
        expect(exportCsv).toBeEnabled();
      });
      await user.click(exportCsv);

      await waitFor(() => {
        expect(exportReport).toHaveBeenCalledWith(
          { kind: "waitlist", campaignId: CAMPAIGN_ID },
          "csv",
        );
      });
      await waitFor(() => {
        expect(fetchExportDownloadUrl).toHaveBeenCalledWith(JOB_ID);
      });
      await waitFor(() => {
        expect(clickSpy).toHaveBeenCalled();
      });
      // The generic file link is for files the viewer owns outright; an export is the requester's.
      expect(fetchFileDownloadUrl).not.toHaveBeenCalled();
      clickSpy.mockRestore();
    });

    it("offers export instead of an error for a report over the row limit", async () => {
      asUser(EXPORT);
      fetchReport.mockRejectedValue(tooLarge(1000));
      await renderReports();

      expect(await screen.findByText("Too large to show — export instead")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Export CSV" })).toBeInTheDocument();
    });

    it("tells a viewer without the key to narrow an over-limit report, with no buttons", async () => {
      fetchReport.mockRejectedValue(tooLarge(1000));
      await renderReports();

      expect(await screen.findByText("Too large to show — export instead")).toBeInTheDocument();
      expect(screen.getByText(/Narrow the dates or filters/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Export/ })).not.toBeInTheDocument();
    });
  });

  it("shows a refused filter's own reason, and runs again on Try again", async () => {
    fetchReport.mockRejectedValueOnce(
      new ApiError({
        status: 400,
        code: "validation_error",
        message: "Bad filter",
        url: "/reports/admissions-funnel",
        details: [{ field: "stage", issue: "This report cannot be filtered this way." }],
      }),
    );
    fetchReport.mockResolvedValue({ kind: "funnel", rows: [FUNNEL_ROW] });
    const user = await renderReports();

    expect(await screen.findByText("This report cannot be filtered this way.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("table", { name: "Funnel report" })).toBeInTheDocument();
  });
});
