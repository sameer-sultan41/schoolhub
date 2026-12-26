import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ScheduleFormDialog } from "@/features/reporting/schedules/schedule-form-dialog";
import { Services, type ReportScheduleRecord, type SavedReportRecord } from "@/services";
import { byMethod } from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import { savedReport } from "@/services/modules/reporting/saved-reports/__tests__/saved-reports-fixtures";
import {
  AYESHA,
  PRINCIPALS,
  reportSchedule,
  SCHEDULE_ID,
} from "@/services/modules/reporting/schedules/__tests__/schedules-fixtures";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";
import { asUser, fetchReport, refusal, SCHEDULER, stubReporting } from "./reporting-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportingServicesMock: () => unknown }>("./reporting-services-mock")
    .reportingServicesMock(),
);

const createSchedule = mocked(Services.reportSchedules.createSchedule);
const updateSchedule = mocked(Services.reportSchedules.updateSchedule);
const fetchRecipientOptions = mocked(Services.reportSchedules.fetchRecipientOptions);
const onClose = jest.fn();

function renderForm(
  props: { savedReport: SavedReportRecord } | { schedule: ReportScheduleRecord } = {
    savedReport: savedReport(),
  },
) {
  renderWithProviders(<ScheduleFormDialog {...props} onClose={onClose} />);
  return userEvent.setup();
}

/** Fills everything the new-schedule form leaves open. */
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: "File" })).toHaveTextContent("Choose a file");
  });
  await pick(user, "File", "PDF");
  await user.click(screen.getByRole("button", { name: "Add a person or role" }));
  await user.click(await screen.findByRole("button", { name: /^Ayesha Khan/ }));
}

const save = () => screen.getByRole("button", { name: "Save" });

describe("ScheduleFormDialog", () => {
  beforeEach(() => {
    stubReporting("/reports/saved");
    asUser(SCHEDULER);
    fetchRecipientOptions.mockResolvedValue({
      users: [{ id: AYESHA.id, label: AYESHA.name }],
      roles: [{ id: PRINCIPALS.id, label: PRINCIPALS.name }],
    });
  });

  it("double submit creates one schedule", async () => {
    let answer: (value: ReportScheduleRecord) => void = () => undefined;
    createSchedule.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const user = renderForm();
    await fill(user);

    await user.dblClick(save());

    await waitFor(() => {
      expect(createSchedule).toHaveBeenCalledTimes(1);
    });
    answer(reportSchedule());
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(createSchedule).toHaveBeenCalledTimes(1);
  });

  it("names the school's time zone, and refuses a time off the quarter hour", async () => {
    const user = renderForm();
    const time = await screen.findByLabelText("Time at the school (Asia/Karachi)");
    await fill(user);

    fireEvent.change(time, { target: { value: "07:31" } });
    await user.click(save());

    expect(await screen.findByText("Choose a quarter hour, such as 07:30.")).toBeInTheDocument();
    expect(createSchedule).not.toHaveBeenCalled();
  });

  it("says what happens to the 31st in a shorter month", async () => {
    const user = renderForm();
    await pick(user, "How often", "Every month");
    expect(screen.queryByText(/In a shorter month/)).not.toBeInTheDocument();

    await pick(user, "Day of the month", "31");

    expect(screen.getByText("In a shorter month it is sent on the last day.")).toBeInTheDocument();
  });

  it("offers only the report's own file types", async () => {
    fetchReport.mockResolvedValue(byMethod({ formats: ["csv", "xlsx"] }));
    const user = renderForm();
    const file = screen.getByRole("combobox", { name: "File" });
    await waitFor(() => {
      expect(file).toHaveTextContent("Choose a file type");
    });

    await user.click(file);

    const options = await screen.findAllByRole("option");
    expect(options.map(({ textContent }) => textContent)).toEqual(["CSV", "XLSX"]);
  });

  it("keeps the form and shows each refusal", async () => {
    const issue = "A schedule sends to at most 50 people.";
    createSchedule.mockRejectedValueOnce(refusal(409, "schedule_limit_reached"));
    createSchedule.mockRejectedValueOnce(
      refusal(422, "domain_rule_violation", [{ field: "recipients", issue }]),
    );
    const user = renderForm();
    await fill(user);

    await user.click(save());
    expect(await screen.findByText(/as many active report schedules/)).toBeInTheDocument();
    await user.click(save());

    expect(await screen.findByText(issue)).toBeInTheDocument();
    expect(screen.queryByText(/as many active report schedules/)).not.toBeInTheDocument();
    expect(screen.getByText("Ayesha Khan")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps a recipient that is no longer available, without showing its id", async () => {
    updateSchedule.mockResolvedValue(reportSchedule());
    const schedule = reportSchedule({ recipient_users: [{ id: "gone-id", name: null }] });
    const user = renderForm({ schedule });
    const recipients = within(screen.getByRole("group", { name: "Send to" }));
    expect(recipients.getByText("No longer available")).toBeInTheDocument();
    expect(recipients.queryByText(/gone-id/)).not.toBeInTheDocument();
    expect(save()).toBeDisabled();

    await pick(user, "How often", "Every day");
    await user.click(save());

    await waitFor(() => {
      expect(updateSchedule).toHaveBeenCalledWith(SCHEDULE_ID, { frequency: "daily" });
    });
  });
});
