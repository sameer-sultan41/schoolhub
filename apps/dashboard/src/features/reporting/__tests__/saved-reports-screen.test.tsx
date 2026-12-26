import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SavedReportsScreen } from "@/features/reporting/saved/saved-reports-screen";
import { Services } from "@/services";
import { byMethod } from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import {
  PRINCIPAL_ROLE_ID,
  savedReport,
  SAVED_REPORT_ID,
} from "@/services/modules/reporting/saved-reports/__tests__/saved-reports-fixtures";
import { reportSchedule } from "@/services/modules/reporting/schedules/__tests__/schedules-fixtures";
import { lastArg, mocked, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";
import { asUser, fetchReports, refusal, SCHEDULER, stubReporting } from "./reporting-test-support";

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

  it("tells an empty list from a search that found nothing", async () => {
    fetchSavedReportPage.mockResolvedValue(numberedPage([]));
    const user = renderScreen();
    expect(await screen.findByText("No saved reports yet")).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Search saved reports" }), "zzz");

    expect(await screen.findByText("No saved report matches")).toBeInTheDocument();
  });
});
