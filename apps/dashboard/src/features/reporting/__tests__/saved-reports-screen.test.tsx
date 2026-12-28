import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SavedReportsScreen } from "@/features/reporting/saved/saved-reports-screen";
import { Services, type SavedReportRecord } from "@/services";
import {
  byMethod,
  outstandingAging,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import {
  oldAgingReport,
  PRINCIPAL_ROLE_ID,
  savedReport,
  SAVED_REPORT_ID,
} from "@/services/modules/reporting/saved-reports/__tests__/saved-reports-fixtures";
import { reportSchedule } from "@/services/modules/reporting/schedules/__tests__/schedules-fixtures";
import { lastArg, mocked, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { refetchAll, renderWithClient, renderWithProviders } from "@/test-utils";
import {
  asUser,
  fetchReport,
  fetchReports,
  goBack,
  refusal,
  SCHEDULER,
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

const fetchSavedReportPage = mocked(Services.savedReports.fetchSavedReportPage);
const updateSavedReport = mocked(Services.savedReports.updateSavedReport);
const copySavedReport = mocked(Services.savedReports.copySavedReport);
const deleteSavedReport = mocked(Services.savedReports.deleteSavedReport);
const fetchSharingRoles = mocked(Services.savedReports.fetchSharingRoles);
const createSchedule = mocked(Services.reportSchedules.createSchedule);
const fetchRecipientOptions = mocked(Services.reportSchedules.fetchRecipientOptions);

const NAME = "December collection";
const shared = savedReport({ is_own: false, owner_name: "Sana Malik", visibility: "tenant" });

function renderScreen() {
  renderWithProviders(<SavedReportsScreen />);
  return userEvent.setup();
}

describe("SavedReportsScreen", () => {
  beforeEach(() => {
    stubReporting("/reports/saved");
    asUser(SCHEDULER);
    fetchReports.mockResolvedValue([byMethod()]);
    fetchSavedReportPage.mockResolvedValue(numberedPage([savedReport()]));
    fetchSharingRoles.mockResolvedValue([{ id: PRINCIPAL_ROLE_ID, label: "Principal" }]);
    fetchRecipientOptions.mockResolvedValue({
      users: [],
      roles: [{ id: PRINCIPAL_ROLE_ID, label: "Principal" }],
    });
  });

  it("opens a saved report with its own filters", async () => {
    renderScreen();

    expect(await screen.findByRole("link", { name: NAME })).toHaveAttribute(
      "href",
      "/reports/fees.collection-by-method?period=this_month",
    );
    expect(rowOf(NAME).getByText("Fee collection by payment method")).toBeInTheDocument();
    expect(rowOf(NAME).getByText("Only you")).toBeInTheDocument();
  });

  it("filters by owner in the address", async () => {
    const user = renderScreen();
    await screen.findByRole("link", { name: NAME });

    await pick(user, "Whose reports", "Shared with me");

    await waitFor(() => {
      expect(lastArg(fetchSavedReportPage)).toEqual(expect.objectContaining({ mine: false }));
    });
    expect(urlParam("owner")).toBe("shared");
  });

  it("sharing warns that viewers see their own rows", async () => {
    updateSavedReport.mockResolvedValue(savedReport({ visibility: "role" }));
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: `Edit ${NAME}` }));
    const dialog = within(screen.getByRole("dialog", { name: "Edit saved report" }));
    expect(dialog.queryByText(/They see their own rows, not yours/)).not.toBeInTheDocument();

    await pick(user, "Who can see it", "One role");
    expect(dialog.getByText(/They see their own rows, not yours/)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Save" }));
    expect(await dialog.findByText("Choose the role to share with.")).toBeInTheDocument();
    expect(updateSavedReport).not.toHaveBeenCalled();

    await pick(user, "Role", "Principal");
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateSavedReport).toHaveBeenCalledWith(SAVED_REPORT_ID, {
        visibility: "role",
        shared_role_id: PRINCIPAL_ROLE_ID,
      });
    });
  });

  it("says a saved report's dates are fixed only while the report takes dates", async () => {
    const old = oldAgingReport();
    const period = { name: "custom", start_date: "2026-11-01", end_date: "2026-11-30" } as const;
    fetchSavedReportPage.mockResolvedValue(
      numberedPage([old, savedReport({ config: { filters: {}, period } })]),
    );
    fetchReport.mockImplementation((key) =>
      Promise.resolve(key === old.report_key ? outstandingAging() : byMethod()),
    );
    const { queryClient } = renderWithClient(<SavedReportsScreen />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: `Edit ${NAME}` }));
    expect(await screen.findByText(/This report has fixed dates/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await user.click(screen.getByRole("button", { name: `Edit ${old.name}` }));
    await refetchAll(queryClient);
    expect(fetchReport).toHaveBeenLastCalledWith(old.report_key);
    expect(screen.getByRole("dialog", { name: "Edit saved report" })).toBeInTheDocument();
    expect(screen.queryByText(/This report has fixed dates/)).not.toBeInTheDocument();
  });

  it("keeps the form and shows the reason when a name is taken", async () => {
    const issue = "You already have a saved report with this name.";
    updateSavedReport.mockRejectedValue(
      refusal(400, "validation_error", [{ field: "name", issue }]),
    );
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: `Edit ${NAME}` }));
    const name = screen.getByRole("textbox", { name: "Name" });

    await user.clear(name);
    await user.type(name, "Fees");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(issue)).toBeInTheDocument();
    expect(name).toHaveValue("Fees");
  });

  it("closes without a request when the name only gained a space", async () => {
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: `Edit ${NAME}` }));

    await user.type(screen.getByRole("textbox", { name: "Name" }), " ");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(updateSavedReport).not.toHaveBeenCalled();
  });

  it("returns the focus to the row's button on Escape, having sent nothing", async () => {
    const user = renderScreen();
    const edit = await screen.findByRole("button", { name: `Edit ${NAME}` });
    await user.click(edit);
    await screen.findByRole("dialog", { name: "Edit saved report" });

    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(edit).toHaveFocus();
    });
    expect(updateSavedReport).not.toHaveBeenCalled();
  });

  it("offers only a copy of someone else's report", async () => {
    fetchSavedReportPage.mockResolvedValue(numberedPage([shared]));
    renderScreen();

    expect(await screen.findByRole("button", { name: `Copy ${NAME}` })).toBeInTheDocument();
    for (const action of ["Edit", "Schedule", "Delete"]) {
      expect(screen.queryByRole("button", { name: `${action} ${NAME}` })).not.toBeInTheDocument();
    }
    expect(rowOf(NAME).getByText("Sana Malik")).toBeInTheDocument();
  });

  it("copying a shared report allows scheduling it", async () => {
    const copy = savedReport({ id: "copy-1", name: `${NAME} (2)` });
    fetchSavedReportPage.mockResolvedValue(numberedPage([shared]));
    copySavedReport.mockResolvedValue(copy);
    createSchedule.mockResolvedValue(reportSchedule());
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: `Copy ${NAME}` }));
    await user.click(screen.getByRole("button", { name: "Copy" }));
    await user.click(await screen.findByRole("button", { name: "Schedule the copy" }));

    const dialog = within(await screen.findByRole("dialog", { name: `Schedule ${copy.name}` }));
    await waitFor(() => {
      expect(dialog.getByRole("combobox", { name: "File" })).toHaveTextContent("Choose a file");
    });
    await pick(user, "File", "PDF");
    await user.click(dialog.getByRole("button", { name: "Add a person or role" }));
    await user.click(await screen.findByRole("button", { name: /^Principal/ }));
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createSchedule).toHaveBeenCalledWith({
        saved_report_id: "copy-1",
        frequency: "weekly",
        run_at: { time: "07:30", weekday: 0 },
        format: "pdf",
        recipients: { user_ids: [], role_ids: [PRINCIPAL_ROLE_ID] },
      });
    });
    expect(copySavedReport).toHaveBeenCalledWith(SAVED_REPORT_ID);
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Schedule the copy" })).not.toBeInTheDocument();
    });
  });

  it("schedules the copy as the list shows it now, not as it was made", async () => {
    const copy = savedReport({ id: "copy-1", name: `${NAME} (2)` });
    fetchSavedReportPage.mockResolvedValue(numberedPage([shared]));
    copySavedReport.mockResolvedValue(copy);
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: `Copy ${NAME}` }));
    fetchSavedReportPage.mockResolvedValue(numberedPage([{ ...copy, name: "Renamed" }, shared]));

    await user.click(screen.getByRole("button", { name: "Copy" }));

    expect(
      await screen.findByText("Your copy is called Renamed. You can now schedule it."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Schedule the copy" }));
    expect(await screen.findByRole("dialog", { name: "Schedule Renamed" })).toBeInTheDocument();
  });

  it("says a scheduled report cannot be deleted before its schedule", async () => {
    deleteSavedReport.mockRejectedValue(refusal(409, "conflict"));
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: `Delete ${NAME}` }));

    const dialog = within(screen.getByRole("alertdialog", { name: `Delete ${NAME}?` }));
    await user.click(dialog.getByRole("button", { name: "Delete" }));

    expect(await dialog.findByText(/Delete the schedule first/)).toBeInTheDocument();
  });

  it("offers no schedule for a report that cannot be exported", async () => {
    fetchReports.mockResolvedValue([byMethod({ can_export: false })]);
    renderScreen();

    expect(await screen.findByRole("button", { name: `Edit ${NAME}` })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: `Schedule ${NAME}` })).not.toBeInTheDocument();
    });
  });

  it.each([
    [403, "module_disabled", "This is turned off for your school"],
    [403, "permission_denied", "You don't have access to this"],
  ])("explains a %i %s", async (status, code, title) => {
    fetchSavedReportPage.mockRejectedValue(refusal(status, code));
    renderScreen();

    expect(await screen.findByText(title)).toBeInTheDocument();
  });

  it.each(["\u{1F600}", "\u0641\u06CC\u0633", "x".repeat(150)])(
    "searches for %j as it was typed",
    async (text) => {
      const user = renderScreen();
      await user.click(await screen.findByRole("textbox", { name: "Search saved reports" }));

      await user.paste(text);

      await waitFor(() => {
        expect(lastArg(fetchSavedReportPage)).toEqual(expect.objectContaining({ search: text }));
      });
      expect(urlParam("search")).toBe(text);
    },
  );

  it("ignores a late answer to a filter that has changed", async () => {
    let answerMine: (page: ReturnType<typeof numberedPage<SavedReportRecord>>) => void = () =>
      undefined;
    const user = renderScreen();
    await screen.findByRole("link", { name: NAME });
    fetchSavedReportPage.mockImplementation(({ mine }) =>
      mine
        ? new Promise((resolve) => {
            answerMine = resolve;
          })
        : Promise.resolve(numberedPage([savedReport({ name: "Shared one", is_own: false })])),
    );
    await pick(user, "Whose reports", "Mine");
    await waitFor(() => {
      expect(lastArg(fetchSavedReportPage)).toEqual(expect.objectContaining({ mine: true }));
    });
    await pick(user, "Whose reports", "Shared with me");
    await screen.findByRole("link", { name: "Shared one" });

    await act(async () => {
      answerMine(numberedPage([savedReport({ name: "Late one" })]));
      await Promise.resolve();
    });

    expect(screen.getByRole("link", { name: "Shared one" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Late one" })).not.toBeInTheDocument();
  });

  it("Back brings back the search and the filter", async () => {
    window.history.replaceState(null, "", "/reports/saved?search=fees&owner=mine");
    window.history.pushState(null, "", "/reports/saved");
    renderScreen();
    await screen.findByRole("link", { name: NAME });

    await goBack();

    expect(screen.getByRole("textbox", { name: "Search saved reports" })).toHaveValue("fees");
    await waitFor(() => {
      expect(lastArg(fetchSavedReportPage)).toEqual(
        expect.objectContaining({ search: "fees", mine: true }),
      );
    });
  });

  it("tells an empty list from a search that found nothing", async () => {
    fetchSavedReportPage.mockResolvedValue(numberedPage([]));
    const user = renderScreen();
    expect(await screen.findByText("No saved reports yet")).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Search saved reports" }), "zzz");

    expect(await screen.findByText("No saved report matches")).toBeInTheDocument();
  });
});
