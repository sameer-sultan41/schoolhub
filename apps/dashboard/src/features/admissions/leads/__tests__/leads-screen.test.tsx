import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { localInputToIso } from "@/lib/helpers";
import { ApiError, Services } from "@/services";
import {
  CAMPAIGN_ID,
  campaignPage,
  campaignRecord,
} from "@/services/modules/admissions/campaigns/__tests__/campaigns-fixtures";
import {
  APPLICATION_ID,
  convertedApplication,
  LEAD_ID,
  leadPage,
  leadRecord,
} from "@/services/modules/admissions/leads/__tests__/leads-fixtures";
import { CAMPUS_ID } from "@/test-fixtures/academics";
import { buildUser, renderWithProviders, setUrl } from "@/test-utils";

import { LeadsTable } from "../leads-table";
import { LeadsToolbar } from "../leads-toolbar";

// The router is this file's own, so the navigation to the new draft can be asserted.
const mockPush = jest.fn();
const mockRouter = { push: mockPush };
jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return { ...testUtils.createNavigationMock(), useRouter: () => mockRouter };
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    leads: {
      fetchLeadPage: jest.fn(),
      updateLead: jest.fn(),
      convertLead: jest.fn(),
      triggerLeadImport: jest.fn(),
    },
    admissionCampaigns: { fetchCampaignPage: jest.fn() },
    jobs: { fetchJob: jest.fn() },
    schoolOrganization: { fetchClasses: jest.fn() },
    dashboard: { fetchCampuses: jest.fn() },
  },
}));

const leads = jest.mocked(Services.leads);
const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);
const OVERDUE_LEAD_ID = "c07b8c9d-0e1f-4a2b-9c3d-5e6f7a8b9c0d";

/** `admission_staff`'s lead keys, less the ones a test leaves out. */
function userWith(...permissions: PermissionKey[]): AuthenticatedUser {
  return buildUser(["admissions.lead.view", "admissions.campaign.view", ...permissions]);
}

beforeEach(() => {
  setUrl("/admissions/leads");
  mockPush.mockReset();
  mockFetchCurrentUser
    .mockReset()
    .mockResolvedValue(
      userWith("admissions.lead.create", "admissions.lead.update", "admissions.lead.convert"),
    );
  for (const mock of Object.values(leads)) mock.mockReset();
  leads.fetchLeadPage.mockResolvedValue(leadPage([leadRecord()]));
  leads.updateLead.mockResolvedValue(leadRecord());
  leads.convertLead.mockResolvedValue(convertedApplication());
  jest
    .mocked(Services.admissionCampaigns.fetchCampaignPage)
    .mockResolvedValue(campaignPage([campaignRecord({ status: "open", campus_id: null })]));
  jest.mocked(Services.jobs.fetchJob).mockReset();
  jest.mocked(Services.schoolOrganization.fetchClasses).mockResolvedValue([]);
  jest
    .mocked(Services.dashboard.fetchCampuses)
    .mockResolvedValue([{ id: CAMPUS_ID, name: "Main Campus" }] as Awaited<
      ReturnType<typeof Services.dashboard.fetchCampuses>
    >);
});

function renderScreen() {
  renderWithProviders(
    <>
      <LeadsToolbar />
      <LeadsTable />
    </>,
  );
  return userEvent.setup();
}

describe("lead queue", () => {
  // Each date disagrees with its flag: only the server's flag may mark a row overdue.
  it("lead queue sorted by next_follow_up_at, overdue highlighted", async () => {
    leads.fetchLeadPage.mockResolvedValue(
      leadPage([
        leadRecord({
          id: OVERDUE_LEAD_ID,
          student_name: "Hamza Ali",
          next_follow_up_at: "2099-01-10T09:00:00Z",
          is_follow_up_due: true,
        }),
        leadRecord({ next_follow_up_at: "2020-01-10T09:00:00Z", is_follow_up_due: false }),
      ]),
    );
    renderScreen();

    const overdueRow = (await screen.findByText("Hamza Ali")).closest("tr") as HTMLElement;
    const notDueRow = screen.getByText("Ali Raza").closest("tr") as HTMLElement;

    expect(leads.fetchLeadPage).toHaveBeenCalledWith(
      expect.objectContaining({ ordering: "next_follow_up_at" }),
    );
    expect(within(overdueRow).getByText("Overdue")).toBeInTheDocument();
    expect(within(notDueRow).queryByText("Overdue")).not.toBeInTheDocument();
  });

  it("does not mark a lost lead's past follow-up overdue, and offers no follow-up edit", async () => {
    leads.fetchLeadPage.mockResolvedValue(
      leadPage([
        leadRecord({
          stage: "lost",
          next_follow_up_at: "2020-01-10T09:00:00Z",
          is_follow_up_due: false,
        }),
      ]),
    );
    renderScreen();

    const row = (await screen.findByText("Ali Raza")).closest("tr") as HTMLElement;
    expect(within(row).getByText("Lost")).toBeInTheDocument();
    expect(within(row).queryByText("Overdue")).not.toBeInTheDocument();
    expect(
      within(row).queryByRole("button", { name: "Update follow-up for Ali Raza" }),
    ).not.toBeInTheDocument();
  });

  it("does not mark a converted lead's past follow-up overdue, and offers no actions", async () => {
    leads.fetchLeadPage.mockResolvedValue(
      leadPage([
        leadRecord({
          stage: "converted",
          next_follow_up_at: "2020-01-10T09:00:00Z",
          is_follow_up_due: false,
        }),
      ]),
    );
    renderScreen();

    const row = (await screen.findByText("Ali Raza")).closest("tr") as HTMLElement;
    expect(within(row).getByText("Converted")).toBeInTheDocument();
    expect(within(row).queryByText("Overdue")).not.toBeInTheDocument();
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
  });

  it("marks an application_started lead's due follow-up overdue and lets staff move it", async () => {
    leads.fetchLeadPage.mockResolvedValue(
      leadPage([
        leadRecord({
          stage: "application_started",
          next_follow_up_at: "2020-01-10T09:00:00Z",
          is_follow_up_due: true,
        }),
      ]),
    );
    const user = renderScreen();

    const row = (await screen.findByText("Ali Raza")).closest("tr") as HTMLElement;
    expect(within(row).getByText("Overdue")).toBeInTheDocument();
    expect(
      within(row).queryByRole("button", { name: "Convert Ali Raza to an application" }),
    ).not.toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Update follow-up for Ali Raza" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("combobox", { name: "Stage" })).not.toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText("Next follow-up"));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(leads.updateLead).toHaveBeenCalledWith(LEAD_ID, { next_follow_up_at: null });
    });
  });

  it("hides the follow-up edit on an application_started row without lead.update", async () => {
    mockFetchCurrentUser.mockResolvedValue(userWith("admissions.lead.convert"));
    leads.fetchLeadPage.mockResolvedValue(
      leadPage([leadRecord({ stage: "application_started", is_follow_up_due: true })]),
    );
    renderScreen();

    const row = (await screen.findByText("Ali Raza")).closest("tr") as HTMLElement;
    expect(
      within(row).queryByRole("button", { name: "Update follow-up for Ali Raza" }),
    ).not.toBeInTheDocument();
  });
});

describe("lead stage", () => {
  it("reopens a lost lead to contacted", async () => {
    leads.fetchLeadPage.mockResolvedValue(
      leadPage([leadRecord({ stage: "lost", lost_reason: "Fees" })]),
    );
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Update stage for Ali Raza" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: "Stage" }));
    await user.click(await screen.findByRole("option", { name: "Contacted" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(leads.updateLead).toHaveBeenCalledWith(
        LEAD_ID,
        expect.objectContaining({ stage: "contacted" }),
      );
    });
  });

  it("lost stage requires reason", async () => {
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Update stage for Ali Raza" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: "Stage" }));
    await user.click(await screen.findByRole("option", { name: "Lost" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(
      await within(dialog).findByText("Give a reason for losing this lead."),
    ).toBeInTheDocument();
    expect(leads.updateLead).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText("Reason lost"), "Chose another school");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(leads.updateLead).toHaveBeenCalledWith(
        LEAD_ID,
        expect.objectContaining({ stage: "lost", lost_reason: "Chose another school" }),
      );
    });
  });

  it("a stage change alone leaves the follow-up out of the request", async () => {
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Update stage for Ali Raza" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: "Stage" }));
    await user.click(await screen.findByRole("option", { name: "Engaged" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(leads.updateLead).toHaveBeenCalledWith(LEAD_ID, { stage: "engaged" });
    });
  });

  it("sends a follow-up the user changed, and null when they clear it", async () => {
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: "Update stage for Ali Raza" }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Next follow-up"), {
      target: { value: "2099-02-01T10:30" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(leads.updateLead).toHaveBeenLastCalledWith(
        LEAD_ID,
        expect.objectContaining({ next_follow_up_at: localInputToIso("2099-02-01T10:30") }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.click(await screen.findByRole("button", { name: "Update stage for Ali Raza" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Next follow-up"), { target: { value: "" } });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(leads.updateLead).toHaveBeenLastCalledWith(
        LEAD_ID,
        expect.objectContaining({ next_follow_up_at: null }),
      );
    });
  });

  it("offers no stage update or convert without the keys", async () => {
    mockFetchCurrentUser.mockResolvedValue(userWith());
    renderScreen();

    expect(await screen.findByText("Ali Raza")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Update stage for Ali Raza" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Convert Ali Raza to an application" }),
    ).not.toBeInTheDocument();
  });
});

describe("convert to application", () => {
  async function openConvert(user: ReturnType<typeof userEvent.setup>) {
    await user.click(
      await screen.findByRole("button", { name: "Convert Ali Raza to an application" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox", { name: "Campaign" }));
    await user.click(await screen.findByRole("option", { name: "Admissions 2027" }));
    return dialog;
  }

  it("convert to application navigates to the new draft", async () => {
    const user = renderScreen();
    const dialog = await openConvert(user);

    // A school-wide campaign: the application's campus is picked here.
    await user.click(within(dialog).getByRole("combobox", { name: "Campus" }));
    await user.click(await screen.findByRole("option", { name: "Main Campus" }));
    await user.click(within(dialog).getByRole("button", { name: "Start application" }));

    await waitFor(() => {
      expect(leads.convertLead).toHaveBeenCalledWith(LEAD_ID, {
        admission_campaign_id: CAMPAIGN_ID,
        campus_id: CAMPUS_ID,
      });
    });
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/admissions/applications/${APPLICATION_ID}`);
    });
  });

  it("shows the API's campus refusal under the campus picker", async () => {
    leads.convertLead.mockRejectedValue(
      new ApiError({
        code: "validation_error",
        message: "Invalid input.",
        status: 400,
        url: `/leads/${LEAD_ID}:convert`,
        details: [{ field: "campus_id", issue: "This campus is outside your reach." }],
      }),
    );
    const user = renderScreen();
    const dialog = await openConvert(user);

    await user.click(within(dialog).getByRole("combobox", { name: "Campus" }));
    await user.click(await screen.findByRole("option", { name: "Main Campus" }));
    await user.click(within(dialog).getByRole("button", { name: "Start application" }));

    expect(
      await within(dialog).findByText("This campus is outside your reach."),
    ).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("asks for a campus before it calls the API for a school-wide campaign", async () => {
    const user = renderScreen();
    const dialog = await openConvert(user);

    await user.click(within(dialog).getByRole("button", { name: "Start application" }));

    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(leads.convertLead).not.toHaveBeenCalled();

    // Positive control: with a campus picked the same dialog submits.
    await user.click(within(dialog).getByRole("combobox", { name: "Campus" }));
    await user.click(await screen.findByRole("option", { name: "Main Campus" }));
    await user.click(within(dialog).getByRole("button", { name: "Start application" }));
    await waitFor(() => {
      expect(leads.convertLead).toHaveBeenCalledTimes(1);
    });
  });

  it("hides the campus picker for a campaign with its own campus", async () => {
    jest
      .mocked(Services.admissionCampaigns.fetchCampaignPage)
      .mockResolvedValue(campaignPage([campaignRecord({ status: "open", campus_id: CAMPUS_ID })]));
    const user = renderScreen();
    const dialog = await openConvert(user);

    expect(within(dialog).queryByRole("combobox", { name: "Campus" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Start application" }));

    await waitFor(() => {
      expect(leads.convertLead).toHaveBeenCalledWith(LEAD_ID, {
        admission_campaign_id: CAMPAIGN_ID,
      });
    });
  });
});

describe("lead import", () => {
  it("import shows per-row errors from the job result", async () => {
    leads.triggerLeadImport.mockResolvedValue({ jobId: "job-leads-1" });
    jest.mocked(Services.jobs.fetchJob).mockResolvedValue({
      id: "job-leads-1",
      job_type: "import.leads",
      created_at: "2026-12-20T09:00:00Z",
      started_at: "2026-12-20T09:00:01Z",
      status: "succeeded",
      progress: 100,
      result: {
        total: 2,
        succeeded: 1,
        failed: 1,
        errors: [
          { row: "3", field: "phone", issue: "A lead with this phone number already exists." },
        ],
      },
      error: null,
    });
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Import" }));
    const dialog = await screen.findByRole("dialog", { name: "Import leads" });
    await user.upload(
      within(dialog).getByLabelText("File"),
      new File(["guardian_name,phone,student_name\n"], "leads.csv", { type: "text/csv" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Upload" }));

    expect(leads.triggerLeadImport).toHaveBeenCalledWith(expect.any(File));
    const table = within(await within(dialog).findByRole("table"));
    expect(table.getByText("3")).toBeInTheDocument();
    expect(table.getByText("A lead with this phone number already exists.")).toBeInTheDocument();
    expect(within(dialog).getByText("1 imported")).toBeInTheDocument();
  });

  it("offers no Import without admissions.lead.create", async () => {
    mockFetchCurrentUser.mockResolvedValue(userWith("admissions.lead.update"));
    renderScreen();

    expect(
      await screen.findByRole("button", { name: "Update stage for Ali Raza" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Import" })).not.toBeInTheDocument();
  });
});
