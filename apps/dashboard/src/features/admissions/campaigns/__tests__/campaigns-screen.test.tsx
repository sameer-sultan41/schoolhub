import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import {
  CAMPAIGN_ID,
  campaignPage,
  campaignRecord,
} from "@/services/modules/admissions/campaigns/__tests__/campaigns-fixtures";
import { FORM_SCHEMA_MAX_FIELDS } from "@/services/shared/admissions-form";
import { CLASS_ID, PLANNED_SESSION_ID, SESSIONS } from "@/test-fixtures/academics";
import { buildUser, renderWithProviders, setUrl } from "@/test-utils";

import { CampaignFormDialog } from "../campaign-form-dialog";
import { CampaignsTable } from "../campaigns-table";
import { CampaignsToolbar } from "../campaigns-toolbar";
import { CloneCampaignDialog } from "../clone-campaign-dialog";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    admissionCampaigns: {
      fetchCampaignPage: jest.fn(),
      createCampaign: jest.fn(),
      updateCampaign: jest.fn(),
      publishCampaign: jest.fn(),
      closeCampaign: jest.fn(),
      cloneCampaign: jest.fn(),
    },
    schoolOrganization: { fetchAcademicSessions: jest.fn(), fetchClasses: jest.fn() },
    dashboard: { fetchCampuses: jest.fn() },
  },
}));

const campaigns = jest.mocked(Services.admissionCampaigns);
const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);

/** The keys `admission_staff` holds for campaigns, less the ones a test leaves out. */
function userWith(...permissions: PermissionKey[]): AuthenticatedUser {
  return buildUser(["admissions.campaign.view", ...permissions]);
}

/** A form field row as the API stores it. */
function storedField(index: number) {
  return { key: `field_${index}`, label: `Field ${index}`, type: "text", required: false };
}

beforeEach(() => {
  setUrl("/admissions/campaigns");
  mockFetchCurrentUser.mockReset().mockResolvedValue(userWith("admissions.campaign.update"));
  for (const mock of Object.values(campaigns)) mock.mockReset();
  campaigns.fetchCampaignPage.mockResolvedValue(campaignPage([campaignRecord()]));
  campaigns.updateCampaign.mockResolvedValue(campaignRecord());
  campaigns.cloneCampaign.mockResolvedValue(campaignRecord());
  campaigns.publishCampaign.mockResolvedValue(campaignRecord({ status: "open" }));
  jest.mocked(Services.schoolOrganization.fetchAcademicSessions).mockResolvedValue(SESSIONS);
  jest.mocked(Services.schoolOrganization.fetchClasses).mockResolvedValue([]);
  jest.mocked(Services.dashboard.fetchCampuses).mockResolvedValue([]);
});

describe("campaigns screen", () => {
  function renderScreen() {
    renderWithProviders(
      <>
        <CampaignsToolbar />
        <CampaignsTable />
      </>,
    );
    return userEvent.setup();
  }

  it("publish button hidden without admissions.campaign.publish", async () => {
    renderScreen();

    // The row has rendered with its other actions, so Publish is absent by the key alone.
    expect(await screen.findByRole("button", { name: "Edit Admissions 2027" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Publish Admissions 2027" }),
    ).not.toBeInTheDocument();
  });

  it("publishes a draft for a holder of admissions.campaign.publish", async () => {
    mockFetchCurrentUser.mockResolvedValue(
      userWith("admissions.campaign.update", "admissions.campaign.publish"),
    );
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Publish Admissions 2027" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));

    await waitFor(() => {
      expect(campaigns.publishCampaign).toHaveBeenCalledWith(CAMPAIGN_ID);
    });
  });

  it("offers no Publish on a campaign already on the website", async () => {
    mockFetchCurrentUser.mockResolvedValue(
      userWith("admissions.campaign.update", "admissions.campaign.publish"),
    );
    campaigns.fetchCampaignPage.mockResolvedValue(
      campaignPage([campaignRecord({ status: "open", is_published_on_website: true })]),
    );

    renderScreen();

    expect(
      await screen.findByRole("button", { name: "Close Admissions 2027" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Publish Admissions 2027" }),
    ).not.toBeInTheDocument();
  });

  it("sends the status filter from the URL", async () => {
    setUrl("/admissions/campaigns?status=open");

    renderScreen();

    await waitFor(() => {
      expect(campaigns.fetchCampaignPage).toHaveBeenCalledWith(
        expect.objectContaining({ status: "open", ordering: "-start_date" }),
      );
    });
  });
});

describe("campaign form dialog", () => {
  function renderForm(record = campaignRecord()) {
    renderWithProviders(<CampaignFormDialog open onOpenChange={jest.fn()} record={record} />);
    return userEvent.setup();
  }

  it("campaign form rejects end before start", async () => {
    const user = renderForm();
    const dialog = await screen.findByRole("dialog");

    fireEvent.change(within(dialog).getByLabelText("End date"), {
      target: { value: "2026-12-01" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(
      await within(dialog).findByText("The campaign cannot end before it starts."),
    ).toBeInTheDocument();
    expect(campaigns.updateCampaign).not.toHaveBeenCalled();
  });

  it("saves the same campaign once its dates are in order", async () => {
    const user = renderForm();
    const dialog = await screen.findByRole("dialog");

    fireEvent.change(within(dialog).getByLabelText("End date"), {
      target: { value: "2027-02-28" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(campaigns.updateCampaign).toHaveBeenCalledWith(CAMPAIGN_ID, {
        end_date: "2027-02-28",
      });
    });
  });

  it("a seats-only edit leaves out a class deactivated since it was saved", async () => {
    // The class is no longer active: only the unfiltered list (no `isActive`) still names it.
    jest
      .mocked(Services.schoolOrganization.fetchClasses)
      .mockImplementation((params) =>
        Promise.resolve(params?.isActive ? [] : [{ id: CLASS_ID, name: "Class 3" }]),
      );
    const user = renderForm(campaignRecord({ target_class_ids: [CLASS_ID] }));
    const dialog = await screen.findByRole("dialog");

    // Still shown, ticked, so it can be unticked.
    expect(
      await within(dialog).findByRole("checkbox", { name: "Class 3 (inactive)" }),
    ).toBeChecked();
    const seats = within(dialog).getByRole("textbox", { name: "Seat target" });
    await user.clear(seats);
    await user.type(seats, "50");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(campaigns.updateCampaign).toHaveBeenCalledWith(CAMPAIGN_ID, { seats_target: 50 });
    });
  });

  it("sends the class list once a class is unticked", async () => {
    jest
      .mocked(Services.schoolOrganization.fetchClasses)
      .mockImplementation((params) =>
        Promise.resolve(params?.isActive ? [] : [{ id: CLASS_ID, name: "Class 3" }]),
      );
    const user = renderForm(campaignRecord({ target_class_ids: [CLASS_ID] }));
    const dialog = await screen.findByRole("dialog");

    await user.click(await within(dialog).findByRole("checkbox", { name: "Class 3 (inactive)" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(campaigns.updateCampaign).toHaveBeenCalledWith(CAMPAIGN_ID, {
        target_class_ids: [],
      });
    });
  });

  it("keeps Save disabled until something changes, and sends no request for an untouched form", async () => {
    const user = renderForm();
    const dialog = await screen.findByRole("dialog");
    const save = within(dialog).getByRole("button", { name: "Save" });

    expect(save).toBeDisabled();
    await user.click(save);
    expect(campaigns.updateCampaign).not.toHaveBeenCalled();

    // Positive control: the same button works once a field is changed.
    fireEvent.change(within(dialog).getByLabelText("End date"), {
      target: { value: "2027-02-28" },
    });
    await waitFor(() => {
      expect(save).toBeEnabled();
    });
  });

  it("names a saved class as loading, not by its id, until the class list arrives", async () => {
    let resolveAll: (value: { id: string; name: string }[]) => void = () => undefined;
    jest.mocked(Services.schoolOrganization.fetchClasses).mockImplementation((params) =>
      params?.isActive
        ? Promise.resolve([])
        : new Promise((resolve) => {
            resolveAll = resolve;
          }),
    );
    renderForm(campaignRecord({ target_class_ids: [CLASS_ID] }));
    const dialog = await screen.findByRole("dialog");

    expect(await within(dialog).findByRole("checkbox", { name: "Loading class…" })).toBeChecked();
    expect(within(dialog).queryByText(new RegExp(CLASS_ID))).not.toBeInTheDocument();

    resolveAll([{ id: CLASS_ID, name: "Class 3" }]);
    expect(
      await within(dialog).findByRole("checkbox", { name: "Class 3 (inactive)" }),
    ).toBeChecked();
  });

  describe("an edit of the form builder's rows", () => {
    it("sends the whole form when a row's question is edited", async () => {
      const user = renderForm();
      const dialog = await screen.findByRole("dialog");
      const question = within(dialog).getByRole("textbox", { name: "Field 1 question" });
      await user.clear(question);
      await user.type(question, "School before");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(campaigns.updateCampaign).toHaveBeenCalledWith(CAMPAIGN_ID, {
          form_schema: {
            fields: [
              { key: "previous_school", label: "School before", type: "text", required: false },
            ],
          },
        });
      });
    });

    it("sends the whole form when a row is added", async () => {
      const user = renderForm();
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Add field" }));
      await user.type(within(dialog).getByRole("textbox", { name: "Field 2 key" }), "religion");
      await user.type(
        within(dialog).getByRole("textbox", { name: "Field 2 question" }),
        "Religion",
      );
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(campaigns.updateCampaign).toHaveBeenCalledWith(CAMPAIGN_ID, {
          form_schema: {
            fields: [
              { key: "previous_school", label: "Previous school", type: "text", required: false },
              { key: "religion", label: "Religion", type: "text", required: false },
            ],
          },
        });
      });
    });

    it("sends an empty form when the only row is removed", async () => {
      const user = renderForm();
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Remove field 1" }));
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(campaigns.updateCampaign).toHaveBeenCalledWith(CAMPAIGN_ID, {
          form_schema: { fields: [] },
        });
      });
    });
  });

  describe("field builder enforces key pattern and 30 max", () => {
    it("refuses a key that is not lower-case snake_case", async () => {
      const user = renderForm();
      const dialog = await screen.findByRole("dialog");

      const key = within(dialog).getByRole("textbox", { name: "Field 1 key" });
      await user.clear(key);
      await user.type(key, "Previous School");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      expect(
        await within(dialog).findByText(
          "Use lower-case letters, digits and underscores, starting with a letter (up to 40).",
        ),
      ).toBeInTheDocument();
      expect(campaigns.updateCampaign).not.toHaveBeenCalled();
    });

    it("adds a field until the form holds 30", async () => {
      const full = Array.from({ length: FORM_SCHEMA_MAX_FIELDS }, (_, i) => storedField(i + 1));
      const short = full.slice(1);

      const user = renderForm(campaignRecord({ form_schema: { fields: short } }));
      const dialog = await screen.findByRole("dialog");
      const add = within(dialog).getByRole("button", { name: "Add field" });
      expect(add).toBeEnabled();
      await user.click(add);

      expect(within(dialog).getByRole("textbox", { name: "Field 30 key" })).toBeInTheDocument();
      expect(add).toBeDisabled();
    });
  });
});

describe("clone dialog", () => {
  function renderClone() {
    renderWithProviders(
      <CloneCampaignDialog open onOpenChange={jest.fn()} record={campaignRecord()} />,
    );
    return userEvent.setup();
  }

  it("clone dialog requires target session", async () => {
    const user = renderClone();
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "Clone" }));

    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(campaigns.cloneCampaign).not.toHaveBeenCalled();
  });

  it("clones into the session picked", async () => {
    const user = renderClone();
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByRole("combobox", { name: "Into session" }));
    await user.click(await screen.findByRole("option", { name: "2027-28" }));
    await user.click(within(dialog).getByRole("button", { name: "Clone" }));

    await waitFor(() => {
      expect(campaigns.cloneCampaign).toHaveBeenCalledWith(CAMPAIGN_ID, {
        academic_session_id: PLANNED_SESSION_ID,
      });
    });
  });
});
