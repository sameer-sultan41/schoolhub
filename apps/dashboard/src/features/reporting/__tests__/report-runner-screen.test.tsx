import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";

import { SEARCH_DEBOUNCE_MS } from "@/lib/constants";
import type { CatalogRun } from "@/services";
import {
  byMethod,
  byMethodRun,
  CAMPUS_ID,
  everyFilter,
  EXAM_ID,
  gradeDistribution,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import { pick, urlParam } from "@/test-fixtures/list-screen";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";
import {
  fetchCurrentUser,
  fetchFilterOptions,
  fetchReport,
  findReportTable,
  goBack,
  refusal,
  renderRunner,
  Runner,
  runReport,
  stubReport,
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

const PAGE = "/reports/fees.collection-by-method";
const DEFAULT_CONFIG = { filters: {}, period: { name: "this_month" } };
const UNREADABLE = "The link's value could not be read. Choose one.";
const STALE = "The report has changed since this link was made";

describe("ReportRunnerScreen", () => {
  beforeEach(() => {
    stubReporting(PAGE);
  });

  it("runs a report that needs nothing, and says which dates it covers", async () => {
    renderRunner();

    const table = await findReportTable();
    expect(within(table).getByText("Bank transfer")).toBeInTheDocument();
    expect(within(table).getByText("1,500.00")).toBeInTheDocument();
    expect(screen.getByText("December 1st, 2026 to December 31st, 2026")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Fee collection by payment method", level: 1 }),
    ).toBeInTheDocument();
    expect(runReport).toHaveBeenCalledWith("fees.collection-by-method", DEFAULT_CONFIG);
  });

  it("required exam blocks run", async () => {
    const definition = gradeDistribution();
    stubReport(definition, byMethodRun({ columns: definition.columns, rows: [] }));
    fetchFilterOptions.mockResolvedValue([{ id: EXAM_ID, label: "Midterm 2026" }]);
    setUrl("/reports/exams.grade-distribution");
    const user = renderRunner("exams.grade-distribution");

    expect(await screen.findByText("Set Exam, and the report runs.")).toBeInTheDocument();
    expect(runReport).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Choose: Exam (required)" }));
    await user.click(await screen.findByRole("button", { name: "Midterm 2026" }));

    await waitFor(() => {
      expect(runReport).toHaveBeenCalledWith("exams.grade-distribution", {
        filters: { exam: EXAM_ID },
      });
    });
    expect(urlParam("f_exam")).toBe(EXAM_ID);
  });

  it("runs what a shared link holds", async () => {
    const dates = "period=custom&from=2026-12-01&to=2026-12-05";
    setUrl(`${PAGE}?f_campus=${CAMPUS_ID}&${dates}&compare=previous_year`);
    renderRunner();

    await findReportTable();
    expect(runReport).toHaveBeenCalledTimes(1);
    expect(runReport).toHaveBeenCalledWith("fees.collection-by-method", {
      filters: { campus: CAMPUS_ID },
      period: { name: "custom", start_date: "2026-12-01", end_date: "2026-12-05" },
      compare: "previous_year",
    });
  });

  it.each(["x", "99"])("shows the rows for the table page %s in the address", async (page) => {
    setUrl(`${PAGE}?page=${page}`);
    renderRunner();

    expect(within(await findReportTable()).getByText("Cash")).toBeInTheDocument();
    expect(runReport).toHaveBeenCalledWith("fees.collection-by-method", DEFAULT_CONFIG);
  });

  describe("a value in the address that cannot be read", () => {
    it.each([
      ["f_campus=x", () => screen.getByRole("button", { name: "Choose: Campus" })],
      ["period=someday", () => screen.getByRole("combobox", { name: "Period" })],
      ["period=", () => screen.getByRole("combobox", { name: "Period" })],
      ["period=custom&from=2026-12-01&to=nope", () => screen.getByLabelText("To")],
      ["compare=x", () => screen.getByRole("combobox", { name: "Compare with" })],
    ])("stops the report and says so on its own field: %s", async (query, control) => {
      setUrl(`${PAGE}?${query}`);
      renderRunner();

      expect(await screen.findByText("The report hasn't run")).toBeInTheDocument();
      expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([UNREADABLE]);
      expect(control()).toBeInvalid();
      expect(control()).toHaveAccessibleDescription(UNREADABLE);
      expect(runReport).not.toHaveBeenCalled();
    });

    it("still stops the report after another field changes", async () => {
      setUrl(`${PAGE}?f_campus=x`);
      const user = renderRunner();
      await screen.findByText("The report hasn't run");

      await pick(user, "Period", "Last month");

      await waitFor(() => {
        expect(urlParam("period")).toBe("last_month");
      });
      expect(urlParam("f_campus")).toBe("x");
      expect(screen.getByRole("alert")).toHaveTextContent(UNREADABLE);
      expect(runReport).not.toHaveBeenCalled();
    });

    it("runs once the filter is cleared", async () => {
      setUrl(`${PAGE}?f_campus=x`);
      const user = renderRunner();

      await user.click(await screen.findByRole("button", { name: "Clear: Campus" }));

      expect(screen.getByRole("button", { name: "Choose: Campus" })).toHaveFocus();
      await findReportTable();
      expect(urlParam("f_campus")).toBeNull();
      expect(runReport).toHaveBeenCalledWith("fees.collection-by-method", DEFAULT_CONFIG);
    });

    it.each([
      ["period=someday", "Period", "This month"],
      ["compare=x", "Compare with", "No comparison"],
    ])("runs once %s is replaced, also by the usual choice", async (query, name, choice) => {
      setUrl(`${PAGE}?${query}`);
      const user = renderRunner();
      await screen.findByText("The report hasn't run");
      expect(screen.getByRole("combobox", { name })).not.toHaveTextContent(choice);

      await pick(user, name, choice);

      await findReportTable();
      expect(window.location.search).toBe("");
      expect(runReport).toHaveBeenCalledWith("fees.collection-by-method", DEFAULT_CONFIG);
    });
  });

  describe("a setting in the address that the report no longer has", () => {
    it.each([
      ["f_section=x", byMethod(), DEFAULT_CONFIG],
      ["compare=previous_year", byMethod({ compare_on: null }), DEFAULT_CONFIG],
      ["period=last_month", byMethod({ period: "none" }), { filters: {} }],
    ])("stops the report until it is removed: %s", async (query, definition, config) => {
      stubReport(definition);
      setUrl(`${PAGE}?${query}`);
      const user = renderRunner();

      expect(await screen.findByText(STALE)).toBeInTheDocument();
      expect(screen.queryByText("The report hasn't run")).not.toBeInTheDocument();
      expect(runReport).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Remove the old setting" }));

      expect(document.body).not.toHaveFocus();
      await findReportTable();
      expect(screen.queryByText(STALE)).not.toBeInTheDocument();
      expect(window.location.search).toBe("");
      expect(runReport).toHaveBeenCalledTimes(1);
      expect(runReport).toHaveBeenCalledWith("fees.collection-by-method", config);
    });

    it("still stops the report after another field changes", async () => {
      setUrl(`${PAGE}?f_section=x`);
      const user = renderRunner();
      await screen.findByText(STALE);

      await pick(user, "Period", "Last month");

      await waitFor(() => {
        expect(urlParam("period")).toBe("last_month");
      });
      expect(urlParam("f_section")).toBe("x");
      expect(screen.getByText(STALE)).toBeInTheDocument();
      expect(runReport).not.toHaveBeenCalled();
    });

    it("keeps a mistake of the report's own fields when it is removed", async () => {
      setUrl(`${PAGE}?f_section=x&f_campus=x`);
      const user = renderRunner();

      await user.click(await screen.findByRole("button", { name: "Remove the old setting" }));

      await waitFor(() => {
        expect(window.location.search).toBe("?f_campus=x");
      });
      expect(screen.getByText("The report hasn't run")).toBeInTheDocument();
      expect(runReport).not.toHaveBeenCalled();
    });

    it("stops the report again when Back returns to it", async () => {
      setUrl(`${PAGE}?f_section=x`);
      window.history.pushState(null, "", PAGE);
      renderRunner();
      await findReportTable();

      await goBack();

      expect(screen.getByText(STALE)).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      expect(runReport).toHaveBeenCalledTimes(1);
    });
  });

  it("passes over a key of the address that is not the report's", async () => {
    setUrl(`${PAGE}?utm_source=mail&section=x`);
    renderRunner();

    expect(await findReportTable()).toBeInTheDocument();
    expect(runReport).toHaveBeenCalledWith("fees.collection-by-method", DEFAULT_CONFIG);
  });

  describe("custom dates", () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it("keeps a five-digit year in the form until it is corrected, and says so", async () => {
      jest.useFakeTimers({ advanceTimers: true });
      setUrl(`${PAGE}?period=custom&from=2026-12-01&to=2026-12-05`);
      renderRunner();
      await findReportTable();
      const to = screen.getByLabelText("To");

      fireEvent.change(to, { target: { value: "20266-12-05" } });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
      });

      expect(screen.getByRole("alert")).toHaveTextContent("Enter a date with a four-digit year.");
      expect(screen.getByText("The report hasn't run")).toBeInTheDocument();
      expect(to).toHaveValue("20266-12-05");
      expect(urlParam("to")).toBe("2026-12-05");
      expect(runReport).toHaveBeenCalledTimes(1);

      fireEvent.change(to, { target: { value: "2026-12-09" } });
      await waitFor(() => {
        expect(runReport).toHaveBeenLastCalledWith("fees.collection-by-method", {
          filters: {},
          period: { name: "custom", start_date: "2026-12-01", end_date: "2026-12-09" },
        });
      });
    });

    it("start from the school's day, not the viewer's or UTC's", async () => {
      jest.useFakeTimers({ advanceTimers: true, now: new Date("2026-12-31T20:30:00Z") });
      const user = renderRunner();
      await findReportTable();

      await pick(user, "Period", "Custom dates");

      expect(screen.getByLabelText("From")).toHaveValue("2027-01-01");
      expect(screen.getByLabelText("To")).toHaveValue("2027-01-01");
    });

    it("are asked for when the school's day cannot be read", async () => {
      fetchCurrentUser.mockResolvedValue(buildUser(["reports.report.run"]));
      const user = renderRunner();
      await findReportTable();

      await pick(user, "Period", "Custom dates");

      expect(screen.getByLabelText("To")).toHaveValue("");
      expect(screen.getByRole("alert")).toHaveTextContent("Choose both dates.");
    });
  });

  it("writes a change to the address, back at page 1, and runs it", async () => {
    setUrl(`${PAGE}?page=2`);
    const user = renderRunner();
    await findReportTable();

    await pick(user, "Period", "Last month");

    await waitFor(() => {
      expect(urlParam("period")).toBe("last_month");
    });
    expect(urlParam("page")).toBeNull();
    await waitFor(() => {
      expect(runReport).toHaveBeenLastCalledWith("fees.collection-by-method", {
        filters: {},
        period: { name: "last_month" },
      });
    });
  });

  it("takes a change of the address from outside into the form", async () => {
    renderRunner();
    await findReportTable();

    setUrl(`${PAGE}?period=yesterday`);

    expect(screen.getByRole("combobox", { name: "Period" })).toHaveTextContent("Yesterday");
    await waitFor(() => {
      expect(runReport).toHaveBeenLastCalledWith("fees.collection-by-method", {
        filters: {},
        period: { name: "yesterday" },
      });
    });
    expect(urlParam("period")).toBe("yesterday");
  });

  it("does not run a number the report cannot take", async () => {
    stubReport(everyFilter(), byMethodRun({ rows: [] }));
    setUrl("/reports/attendance.defaulters?f_threshold=101");
    renderRunner("attendance.defaulters");

    expect(await screen.findByText("The report hasn't run")).toBeInTheDocument();
    expect(screen.getByText("Enter a number from 0 to 100.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run again" })).not.toBeInTheDocument();
    expect(runReport).not.toHaveBeenCalled();
  });

  it("shows no rows of the report before while the next one runs", async () => {
    const view = renderWithClient(<Runner reportKey="fees.collection-by-method" />);
    await findReportTable();
    let answer: (run: CatalogRun) => void = () => undefined;
    runReport.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    fetchReport.mockResolvedValue(byMethod({ key: "fees.collection-by-cashier" }));

    setUrl("/reports/fees.collection-by-cashier");
    view.rerender(<Runner reportKey="fees.collection-by-cashier" />);

    expect(await screen.findByText("Running the report")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    act(() => {
      answer(byMethodRun({ rows: [{ method: "card", count: 1, total: "5.00" }] }));
    });
    expect(within(await findReportTable()).getByText("Card")).toBeInTheDocument();
  });

  it("ignores a late answer to filters that have changed", async () => {
    const answers: ((run: CatalogRun) => void)[] = [];
    runReport.mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push(resolve);
        }),
    );
    const user = renderRunner();
    await waitFor(() => {
      expect(answers).toHaveLength(1);
    });
    await pick(user, "Period", "Last month");
    await waitFor(() => {
      expect(answers).toHaveLength(2);
    });

    act(() => {
      answers[1]?.(byMethodRun({ rows: [{ method: "card", count: 1, total: "5.00" }] }));
    });
    await findReportTable();
    await act(async () => {
      answers[0]?.(byMethodRun());
      await Promise.resolve();
    });

    const table = screen.getByRole("table");
    expect(within(table).getByText("Card")).toBeInTheDocument();
    expect(within(table).queryByText("Cash")).not.toBeInTheDocument();
  });

  it.each([
    [403, "module_disabled", "This is turned off for your school"],
    [403, "permission_denied", "You don't have access to this"],
    [404, "not_found", "Report not found"],
  ])("explains a %i %s on opening, with no Retry", async (status, code, title) => {
    fetchReport.mockRejectedValue(refusal(status, code));
    renderRunner();

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(runReport).not.toHaveBeenCalled();
  });

  it("module disabled shows a message when it is turned off before the run", async () => {
    runReport.mockRejectedValue(refusal(403, "module_disabled"));
    renderRunner();

    expect(await screen.findByText("This is turned off for your school")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Report filters" })).toBeInTheDocument();
  });

  it("links from an unknown report to the catalog", async () => {
    fetchReport.mockRejectedValue(refusal(404, "not_found"));
    renderRunner("no.such");

    expect(await screen.findByRole("link", { name: "All reports" })).toHaveAttribute(
      "href",
      "/reports",
    );
  });

  it("puts a refused filter's reason under it, and keeps the form", async () => {
    runReport.mockRejectedValue(
      refusal(422, "domain_rule_violation", [
        { field: "filters.campus", issue: "This choice is not available." },
      ]),
    );
    setUrl(`${PAGE}?f_campus=${CAMPUS_ID}`);
    renderRunner();

    expect(await screen.findByText("This choice is not available.")).toBeInTheDocument();
    expect(screen.getByText("The report hasn't run")).toBeInTheDocument();
    expect(urlParam("f_campus")).toBe(CAMPUS_ID);
  });

  it("says under the period that the calendar has no such term", async () => {
    runReport.mockRejectedValue(refusal(422, "no_matching_term"));
    setUrl(`${PAGE}?period=last_term`);
    renderRunner();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "There is no term or session in the school calendar for this period.",
    );
  });

  it("runs a refused report again on request", async () => {
    runReport.mockRejectedValueOnce(refusal(422, "no_matching_term"));
    setUrl(`${PAGE}?period=last_term`);
    const user = renderRunner();

    await user.click(await screen.findByRole("button", { name: "Run again" }));

    expect(await findReportTable()).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(runReport).toHaveBeenCalledTimes(2);
  });

  it.each(["definition", "run"])("retries a %s that did not reach the server", async (step) => {
    const failing = step === "run" ? runReport : fetchReport;
    failing.mockRejectedValueOnce(refusal(0, "network_error"));
    const user = renderRunner();

    expect(
      await screen.findByText("We could not reach the server. Check your connection."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await findReportTable()).toBeInTheDocument();
  });

  it("runs again on request, and shows the new rows", async () => {
    const user = renderRunner();
    await findReportTable();
    runReport.mockResolvedValue(byMethodRun({ rows: [{ method: "card", count: 1, total: "5" }] }));

    await user.click(screen.getByRole("button", { name: "Run again" }));

    expect(await within(screen.getByRole("table")).findByText("Card")).toBeInTheDocument();
    expect(runReport).toHaveBeenCalledTimes(2);
  });
});
