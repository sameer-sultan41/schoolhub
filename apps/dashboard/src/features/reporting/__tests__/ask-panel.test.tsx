import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ReportExportsProvider } from "@/components/reports/report-exports-provider";
import { ReportCatalogScreen } from "@/features/reporting/catalog/report-catalog-screen";
import {
  Services,
  type ReportAnswer,
  type ReportConfig,
  type ReportDefinition,
  type ResolvedReport,
} from "@/services";
import {
  byMethod,
  byMethodRun,
  CAMPUS_ID,
  everyFilter,
  gradeDistribution,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import {
  heldAnswer,
  noReport,
  reportAnswer,
} from "@/services/modules/reporting/questions/__tests__/questions-fixtures";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders } from "@/test-utils";
import {
  asUser,
  fetchFilterOptions,
  fetchReport,
  fetchReports,
  refusal,
  runReport,
  stubReporting,
} from "./reporting-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportingServicesMock: () => unknown }>("./reporting-services-mock")
    .reportingServicesMock(),
);

const askReport = mocked(Services.reportQuestions.askReport);

const RUNNER: PermissionKey[] = ["reports.report.run", "school.settings.view"];
const ASKER: PermissionKey[] = [...RUNNER, "reports.nl-query.query"];
const QUESTION = "fees by method last month";
const BY_METHOD = "Fee collection by payment method";
const KEY = "fees.collection-by-method";
const LAST_MONTH: ReportConfig = { filters: {}, period: { name: "last_month" } };
const HELD = "Check the filters before the report runs";
const STALE = "This page's copy of the report is out of date";

const field = () => screen.getByLabelText("Ask for a report");
const button = (name: string) => screen.getByRole("button", { name });
const answerRegion = () => screen.getByRole("region", { name: BY_METHOD });

function renderCatalog() {
  renderWithProviders(
    <ReportExportsProvider>
      <UserLoaded />
      <ReportCatalogScreen />
    </ReportExportsProvider>,
  );
  return userEvent.setup();
}

async function ask(question = QUESTION) {
  const user = renderCatalog();
  await user.type(await screen.findByLabelText("Ask for a report"), `${question}{Enter}`);
  return user;
}

/** The report the question was read as. */
async function findAnswer(title = BY_METHOD) {
  return within(await screen.findByRole("region", { name: title }));
}

describe("asking for a report in everyday words", () => {
  beforeEach(() => {
    stubReporting("/reports");
    asUser(ASKER);
    fetchReports.mockResolvedValue([byMethod(), gradeDistribution()]);
    askReport.mockReset();
  });

  it("ask shows chosen filters, and its rows without running it again", async () => {
    askReport.mockResolvedValue(reportAnswer());
    await ask();

    const answer = await findAnswer();
    expect(answer.getByRole("combobox", { name: "Period" })).toHaveTextContent("Last month");
    expect(answer.getByText("AI-generated")).toBeInTheDocument();
    expect(await answer.findByRole("table")).toHaveTextContent("1,500.00");
    expect(screen.getByText(`Your question was read as: ${BY_METHOD}`)).toBeInTheDocument();
    expect(screen.queryByText(HELD)).not.toBeInTheDocument();
    expect(answer.getByRole("link", { name: "Open this report" })).toHaveAttribute(
      "href",
      `/reports/${KEY}?period=last_month`,
    );
    expect(askReport.mock.calls).toEqual([[QUESTION]]);
    expect(runReport).not.toHaveBeenCalled();
  });

  it("runs a corrected filter only when asked, and drops the old rows at once", async () => {
    askReport.mockResolvedValue(reportAnswer());
    const user = await ask();
    const answer = await findAnswer();
    await answer.findByRole("table");
    runReport.mockResolvedValue(
      byMethodRun({ rows: [{ method: "cash", count: 1, total: "7.00" }] }),
    );

    await pick(user, "Period", "This month");

    expect(answer.queryByRole("table")).not.toBeInTheDocument();
    expect(answer.getByText(/The filters have changed/)).toBeInTheDocument();
    expect(runReport).not.toHaveBeenCalled();
    await user.click(button("Run report"));

    expect(answerRegion()).toHaveFocus();
    expect(await answer.findByRole("table")).toHaveTextContent("7.00");
    expect(runReport.mock.calls).toEqual([[KEY, { filters: {}, period: { name: "this_month" } }]]);
  });

  it("does not run a report held back for a campus, and names what is open", async () => {
    askReport.mockResolvedValue(heldAnswer());
    fetchFilterOptions.mockResolvedValue([{ id: CAMPUS_ID, label: "North" }]);
    const user = await ask();

    const answer = await findAnswer();
    expect(answer.getByText(HELD)).toBeInTheDocument();
    expect(answer.getByText("Not filled in from your question: Campus.")).toBeInTheDocument();
    expect(answer.queryByRole("link", { name: "Open this report" })).not.toBeInTheDocument();
    expect(answer.queryByRole("table")).not.toBeInTheDocument();
    expect(runReport).not.toHaveBeenCalled();

    await user.click(answer.getByRole("button", { name: "Choose: Campus" }));
    await user.click(await screen.findByRole("button", { name: "North" }));
    await user.click(button("Run report"));

    expect(await answer.findByRole("table")).toBeInTheDocument();
    expect(answer.queryByText(HELD)).not.toBeInTheDocument();
    expect(answer.getByRole("link", { name: "Open this report" })).toBeInTheDocument();
    expect(runReport.mock.calls).toEqual([
      [KEY, { filters: { campus: CAMPUS_ID }, period: { name: "last_month" } }],
    ]);
  });

  it.each<[string, ReportDefinition, Partial<ResolvedReport>, ReportConfig]>([
    ["a filter", byMethod(), { filters: { section: CAMPUS_ID } }, LAST_MONTH],
    ["a comparison", byMethod({ compare_on: null }), { compare: "previous_year" }, LAST_MONTH],
    ["a period", byMethod({ period: "none" }), {}, { filters: {} }],
  ])(
    "runs nothing while the answer sets %s this page's report lacks",
    async (_setting, definition, setting, config) => {
      fetchReports.mockResolvedValue([definition]);
      const answered = reportAnswer();
      askReport.mockResolvedValue({
        ...answered,
        resolved: answered.resolved && { ...answered.resolved, ...setting },
      });
      const user = await ask();

      const answer = await findAnswer();
      expect(answer.getByText(STALE)).toBeInTheDocument();
      expect(answer.queryByRole("table")).not.toBeInTheDocument();
      expect(answer.queryByRole("button", { name: "Run report" })).not.toBeInTheDocument();
      expect(answer.queryByRole("link", { name: "Open this report" })).not.toBeInTheDocument();

      await user.click(button("Remove the setting"));

      expect(answerRegion()).toHaveFocus();
      expect(answer.queryByText(STALE)).not.toBeInTheDocument();
      expect(answer.queryByRole("link", { name: "Open this report" })).not.toBeInTheDocument();
      expect(runReport).not.toHaveBeenCalled();
      await user.click(button("Run report"));

      expect(await answer.findByRole("table")).toBeInTheDocument();
      expect(answer.getByRole("link", { name: "Open this report" })).toBeInTheDocument();
      expect(runReport.mock.calls).toEqual([[KEY, config]]);
    },
  );

  it("cannot run while a choice is one this page's report does not have", async () => {
    fetchReports.mockResolvedValue([everyFilter()]);
    askReport.mockResolvedValue(
      reportAnswer({
        resolved: {
          report_key: "attendance.defaulters",
          filters: { member_type: "visitor" },
          period: { name: "last_month" },
          compare: null,
        },
      }),
    );
    await ask();

    expect(
      await screen.findByText("This value could not be read. Choose one."),
    ).toBeInTheDocument();
    expect(button("Run report")).toBeDisabled();
    expect(screen.queryByRole("link", { name: "Open this report" })).not.toBeInTheDocument();
    expect(screen.queryByText(STALE)).not.toBeInTheDocument();
  });

  it("cannot run while a required filter is empty", async () => {
    askReport.mockResolvedValue(
      reportAnswer({
        resolved: {
          report_key: "exams.grade-distribution",
          filters: { exam: null },
          period: null,
          compare: null,
        },
        result: null,
      }),
    );
    await ask();

    const answer = await findAnswer("Grade distribution");
    expect(answer.getByText("Set Exam first.")).toBeInTheDocument();
    expect(answer.getByRole("button", { name: "Run report" })).toBeDisabled();
    // The report has no period, so none is missing.
    expect(answer.queryByText(/gave no period/)).not.toBeInTheDocument();
  });

  it("says which period it chose when the question gave none", async () => {
    const held = heldAnswer();
    askReport.mockResolvedValue({
      ...held,
      resolved: held.resolved && { ...held.resolved, filters: {}, period: null },
    });
    await ask();

    expect(
      await screen.findByText(/gave no period this report can use, so it was set to: This month/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Not filled in/)).not.toBeInTheDocument();
  });

  it("shows why a corrected run was refused, on its filter", async () => {
    askReport.mockResolvedValue(heldAnswer());
    const issue = "Not one of this report's periods.";
    runReport.mockRejectedValue(
      refusal(422, "domain_rule_violation", [{ field: "period", issue }]),
    );
    const user = await ask();
    const answer = await findAnswer();
    await user.click(button("Run report"));

    expect(await answer.findByText(issue)).toBeInTheDocument();
    runReport.mockResolvedValue(byMethodRun());
    await user.click(button("Run again"));

    expect(answerRegion()).toHaveFocus();
    expect(await answer.findByRole("table")).toBeInTheDocument();
    expect(answer.queryByText(issue)).not.toBeInTheDocument();
  });

  it("retries a run the network stopped", async () => {
    askReport.mockResolvedValue(heldAnswer());
    runReport.mockRejectedValueOnce(refusal(0, "network_error"));
    const user = await ask();
    const answer = await findAnswer();
    await user.click(button("Run report"));

    expect(await answer.findByText(/We could not reach the server/)).toBeInTheDocument();
    await user.click(answer.getByRole("button", { name: "Try again" }));

    expect(answerRegion()).toHaveFocus();
    expect(await answer.findByRole("table")).toBeInTheDocument();
  });

  it("reads a report the catalog on screen does not have yet", async () => {
    fetchReports.mockResolvedValue([gradeDistribution()]);
    fetchReport.mockResolvedValue(byMethod());
    askReport.mockResolvedValue(reportAnswer());
    await ask();

    expect(await (await findAnswer()).findByRole("table")).toBeInTheDocument();
    expect(fetchReport).toHaveBeenCalledWith(KEY);
  });

  it("ask with no match lists suggestions", async () => {
    askReport.mockResolvedValue(noReport());
    await ask();

    const suggested = within(await screen.findByRole("list", { name: "Suggested reports" }));
    expect(suggested.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      `/reports/${KEY}`,
      "/reports/exams.grade-distribution",
    ]);
    expect(suggested.getByRole("link", { name: "Grade distribution" })).toBeInTheDocument();
    expect(screen.getByText(/No single report answers this question/)).toBeInTheDocument();
    expect(screen.queryByText("AI-generated")).not.toBeInTheDocument();
  });

  it("says that AI could not answer, and that the allowance is used", async () => {
    askReport.mockResolvedValue(noReport({ isAnswered: false, budgetWarning: true }));
    await ask();

    expect(await screen.findByText(/AI couldn't answer just now/)).toBeInTheDocument();
    expect(screen.getByText(/the school's for this month, or yours for today/)).toBeInTheDocument();
    expect(screen.queryByText(/No single report/)).not.toBeInTheDocument();
  });

  it.each([
    [403, "module_disabled", /You can still choose a report from the list below/],
    [429, "rate_limited", /Too many requests/],
    [500, "server_error", /Something went wrong on our side/],
    [0, "network_error", /We could not reach the server/],
  ])("a %i %s says why, keeps the question and can be asked again", async (status, code, text) => {
    askReport.mockRejectedValueOnce(refusal(status, code)).mockResolvedValueOnce(reportAnswer());
    const user = await ask();

    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(field()).toHaveValue(QUESTION);
    await user.click(button("Ask"));

    expect(await (await findAnswer()).findByRole("table")).toBeInTheDocument();
    expect(screen.queryByText(text)).not.toBeInTheDocument();
  });

  it("shows why the question itself was refused, and keeps it", async () => {
    const issue = "Ask about one report at a time.";
    askReport.mockRejectedValue(
      refusal(422, "domain_rule_violation", [{ field: "question", issue }]),
    );
    await ask();

    expect(await screen.findByRole("alert")).toHaveTextContent(issue);
    expect(field()).toHaveValue(QUESTION);
    expect(button("Ask")).toBeEnabled();
  });

  it("asks once for two presses, and takes the next question after the answer", async () => {
    let finish: (answer: ReportAnswer) => void = () => {};
    askReport.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const user = await ask(`${QUESTION}{Enter}`);
    expect(askReport).toHaveBeenCalledTimes(1);
    expect(button("Ask")).toBeDisabled();
    finish(reportAnswer());
    await findAnswer();

    askReport.mockResolvedValue(noReport());
    await user.click(button("Ask"));

    expect(await screen.findByRole("list", { name: "Suggested reports" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: BY_METHOD })).not.toBeInTheDocument();
  });

  it.each(["\u{1F600}", "\u062D\u0627\u0636\u0631\u06CC", "a\u200Bb"])(
    "sends %j as it was typed",
    async (question) => {
      askReport.mockResolvedValue(noReport());
      const user = renderCatalog();
      await user.click(await screen.findByLabelText("Ask for a report"));
      await user.paste(question);
      await user.keyboard("{Enter}");

      await waitFor(() => {
        expect(askReport.mock.calls).toEqual([[question]]);
      });
    },
  );

  it("warns against names, and keeps the question out of the URL", async () => {
    askReport.mockResolvedValue(noReport());
    await ask();
    await screen.findByRole("list", { name: "Suggested reports" });

    expect(field()).toHaveAccessibleDescription(
      /sent to an AI service word for word, so don't include people's names/,
    );
    expect(field()).toHaveAttribute("maxlength", "300");
    expect(window.location.search).toBe("");
  });

  it("isn't offered without its key", async () => {
    asUser(RUNNER);
    renderCatalog();
    await screen.findByText(USER_LOADED);

    expect(await screen.findByRole("region", { name: "Exams" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Ask for a report")).not.toBeInTheDocument();
  });

  it("isn't offered to someone who can run no report", async () => {
    fetchReports.mockResolvedValue([]);
    renderCatalog();
    await screen.findByText(USER_LOADED);

    expect(await screen.findByText("No reports for you yet")).toBeInTheDocument();
    expect(screen.queryByLabelText("Ask for a report")).not.toBeInTheDocument();
  });
});
