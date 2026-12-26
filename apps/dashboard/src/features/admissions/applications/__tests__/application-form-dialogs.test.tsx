import { useState } from "react";
import type { PermissionKey } from "@schoolhub/types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError, Services, type ApplicationRecord } from "@/services";
import {
  applicationRecord,
  APPLICATION_ID,
} from "@/services/modules/admissions/applications/__tests__/applications-fixtures";
import {
  campaignPage,
  campaignRecord,
} from "@/services/modules/admissions/campaigns/__tests__/campaigns-fixtures";
import { CAMPUS_ID, CLASS_ID } from "@/test-fixtures/academics";
import { queryKeys } from "@/lib/query-client";
import { buildUser, refetchAll, renderWithClient, renderWithProviders, setUrl } from "@/test-utils";

import { ApplicationEditDialog } from "../application-edit-dialog";
import { ApplicationsToolbar } from "../applications-toolbar";

const mockPush = jest.fn();
jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return { ...testUtils.createNavigationMock(), useRouter: () => ({ push: mockPush }) };
});

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    applications: { createApplication: jest.fn(), updateApplication: jest.fn() },
    admissionCampaigns: { fetchCampaignPage: jest.fn() },
    schoolOrganization: { fetchClasses: jest.fn() },
    schoolSettings: { fetchSchoolSettings: jest.fn() },
    dashboard: { fetchCampuses: jest.fn() },
  },
}));

const applications = jest.mocked(Services.applications);
const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);
const mockFetchCampaigns = jest.mocked(Services.admissionCampaigns.fetchCampaignPage);
const mockFetchClasses = jest.mocked(Services.schoolOrganization.fetchClasses);

const OTHER_CAMPAIGN_ID = "7b2a3f4e-5d6c-4b7a-8899-0a1b2c3d4e5f";
const PAST_CAMPAIGN_ID = "8c3b4a5f-6e7d-4c8b-99aa-1b2c3d4e5f6a";
const OTHER_CLASS_ID = "9d4c5b6a-7f8e-4d9c-8abb-2c3d4e5f6a7b";
const ALWAYS_OPEN = { status: "open", start_date: "2020-01-01", end_date: "2099-12-31" } as const;

/** One question of every type, the first two required. */
const QUESTIONS = {
  fields: [
    { key: "previous_school", label: "Previous school", type: "text", required: true },
    {
      key: "shift",
      label: "Shift",
      type: "select",
      required: true,
      options: ["Morning", "Evening"],
    },
    { key: "reason", label: "Why this school", type: "textarea" },
    { key: "joined_on", label: "Can join on", type: "date" },
    { key: "siblings", label: "Siblings here", type: "number" },
    { key: "needs_transport", label: "Needs transport", type: "boolean" },
  ],
};

const schoolWide = campaignRecord({
  ...ALWAYS_OPEN,
  name: "Admissions 2027",
  target_class_ids: [CLASS_ID],
  form_schema: QUESTIONS,
});
const oneCampus = campaignRecord({
  ...ALWAYS_OPEN,
  id: OTHER_CAMPAIGN_ID,
  name: "North intake",
  campus_id: CAMPUS_ID,
});
const past = campaignRecord({
  ...ALWAYS_OPEN,
  id: PAST_CAMPAIGN_ID,
  name: "Admissions 2020",
  end_date: "2020-12-31",
});

const KEYS: PermissionKey[] = ["admissions.application.create", "school.settings.view"];

beforeEach(() => {
  jest.clearAllMocks();
  setUrl("/admissions/applications");
  mockFetchCurrentUser.mockResolvedValue(buildUser(KEYS));
  mockFetchCampaigns.mockResolvedValue(campaignPage([schoolWide, oneCampus, past]));
  mockFetchClasses.mockResolvedValue([
    { id: CLASS_ID, name: "Grade 1" },
    { id: OTHER_CLASS_ID, name: "Grade 2" },
  ] as Awaited<ReturnType<typeof Services.schoolOrganization.fetchClasses>>);
  jest
    .mocked(Services.schoolSettings.fetchSchoolSettings)
    .mockResolvedValue({ timezone: "Asia/Karachi" } as Awaited<
      ReturnType<typeof Services.schoolSettings.fetchSchoolSettings>
    >);
  jest
    .mocked(Services.dashboard.fetchCampuses)
    .mockResolvedValue([{ id: CAMPUS_ID, name: "Main Campus" }] as Awaited<
      ReturnType<typeof Services.dashboard.fetchCampuses>
    >);
  applications.createApplication.mockResolvedValue(applicationRecord());
  applications.updateApplication.mockResolvedValue(applicationRecord());
});

const field = (name: string) => screen.getByLabelText(name);
const select = (name: string) => screen.getByRole("combobox", { name });

async function choose(user: ReturnType<typeof userEvent.setup>, name: string, option: string) {
  await user.click(select(name));
  await user.click(await screen.findByRole("option", { name: option }));
}

async function type(user: ReturnType<typeof userEvent.setup>, name: string, value: string) {
  await user.clear(field(name));
  await user.type(field(name), value);
}

function refusal(status: number, details: { field: string; issue: string }[] = []) {
  return new ApiError({
    code: status === 400 ? "validation_error" : "domain_rule_violation",
    message: "The request was refused.",
    status,
    url: `/applications/${APPLICATION_ID}`,
    details,
  });
}

describe("entering an application", () => {
  async function openForm() {
    const user = userEvent.setup();
    renderWithProviders(<ApplicationsToolbar />);
    await user.click(await screen.findByRole("button", { name: "New application" }));
    await waitFor(() => {
      expect(screen.getByText("Select a campaign")).toBeInTheDocument();
    });
    return user;
  }

  async function fillFixedFields(user: ReturnType<typeof userEvent.setup>) {
    await type(user, "Applicant name", "Ali Raza");
    await type(user, "Date of birth", "2019-04-01");
    await type(user, "Guardian name", "Sara Raza");
    await type(user, "Guardian phone", "0300 1234567");
  }

  const save = () => screen.getByRole("button", { name: "Save draft" });

  it("is offered only to a holder of the create key", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser(["admissions.application.view"]));
    const { queryClient } = renderWithClient(<ApplicationsToolbar />);

    await refetchAll(queryClient);
    expect(queryClient.getQueryData(queryKeys.currentUser())).toBeDefined();
    expect(screen.queryByRole("button", { name: "New application" })).not.toBeInTheDocument();
  });

  it("lists only campaigns taking applications today", async () => {
    const user = await openForm();
    await waitFor(() => {
      expect(Services.schoolSettings.fetchSchoolSettings).toHaveBeenCalled();
    });

    await user.click(select("Campaign"));

    expect(await screen.findByRole("option", { name: "Admissions 2027" })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("option", { name: "Admissions 2020" })).not.toBeInTheDocument();
    });
  });

  it("sends a draft with the campus, a targeted class and each answer in its own type", async () => {
    const user = await openForm();
    await choose(user, "Campaign", "Admissions 2027");
    await choose(user, "Campus", "Main Campus");
    await user.click(select("Class"));
    expect(screen.queryByRole("option", { name: "Grade 2" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: "Grade 1" }));
    await fillFixedFields(user);
    await choose(user, "Shift", "Morning");
    await type(user, "Why this school", "Close to home");
    await type(user, "Can join on", "2027-04-01");
    await type(user, "Siblings here", "2");
    await choose(user, "Needs transport", "No");

    // Unanswered until both clicks are in, as a real request would be.
    let answer: (record: ApplicationRecord) => void = () => undefined;
    applications.createApplication.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await user.dblClick(save());
    await waitFor(() => {
      expect(applications.createApplication).toHaveBeenCalled();
    });
    answer(applicationRecord());

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/admissions/applications/${APPLICATION_ID}`);
    });
    expect(applications.createApplication).toHaveBeenCalledTimes(1);
    // "Previous school" is required, and a draft may still leave it out.
    expect(applications.createApplication).toHaveBeenCalledWith({
      admission_campaign_id: schoolWide.id,
      campus_id: CAMPUS_ID,
      class_id: CLASS_ID,
      applicant_name: "Ali Raza",
      applicant_dob: "2019-04-01",
      applicant_gender: "",
      guardian_name: "Sara Raza",
      guardian_phone: "0300 1234567",
      guardian_email: "",
      form_data: {
        shift: "Morning",
        reason: "Close to home",
        joined_on: "2027-04-01",
        siblings: 2,
        needs_transport: false,
      },
    });
  });

  it("starts the questions, the class and the campus again when the campaign changes", async () => {
    const user = await openForm();
    await choose(user, "Campaign", "Admissions 2027");
    await choose(user, "Campus", "Main Campus");
    await choose(user, "Class", "Grade 1");
    await type(user, "Previous school", "Little Stars");

    await choose(user, "Campaign", "North intake");

    expect(field("Previous school")).toHaveValue("");
    expect(select("Class")).toHaveTextContent("Select a class");
    // Its own campus decides, so none is asked for.
    expect(screen.queryByRole("combobox", { name: "Campus" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Siblings here")).not.toBeInTheDocument();

    await choose(user, "Campaign", "Admissions 2027");
    expect(select("Campus")).toHaveTextContent("Select a campus");
  });

  it("shows a refused answer under its own input", async () => {
    applications.createApplication.mockRejectedValue(
      refusal(400, [{ field: "form_data.previous_school", issue: "At most 150 characters." }]),
    );
    const user = await openForm();
    await choose(user, "Campaign", "North intake");
    await choose(user, "Class", "Grade 2");
    await fillFixedFields(user);

    await user.click(save());

    expect(await screen.findByText("At most 150 characters.")).toBeInTheDocument();
    expect(field("Previous school")).toHaveAccessibleDescription(/At most 150 characters\./);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("says so when the campaigns can't be read", async () => {
    mockFetchCampaigns.mockRejectedValue(refusal(403));
    const user = userEvent.setup();
    renderWithProviders(<ApplicationsToolbar />);

    await user.click(await screen.findByRole("button", { name: "New application" }));

    expect(await screen.findByText(/The campaigns couldn't be loaded/)).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });
});

describe("editing an application", () => {
  const stored = applicationRecord({
    campus_id: CAMPUS_ID,
    form_data: { shift: "Morning", siblings: 2 },
  });

  /** The dialog over a record someone else can change while it is open. */
  function Page({
    record,
    campaign,
    later,
  }: {
    record: ApplicationRecord;
    campaign?: typeof schoolWide;
    later?: ApplicationRecord;
  }) {
    const [application, setApplication] = useState(record);
    return (
      <>
        <button
          type="button"
          onClick={() => {
            if (later) setApplication(later);
          }}
        >
          Changed by a colleague
        </button>
        <ApplicationEditDialog
          open
          onOpenChange={jest.fn()}
          application={application}
          campaign={campaign}
        />
      </>
    );
  }

  function openEdit(props: Partial<Parameters<typeof Page>[0]> = {}) {
    renderWithProviders(<Page record={stored} campaign={schoolWide} {...props} />);
    return userEvent.setup();
  }

  const save = () => screen.getByRole("button", { name: "Save" });
  const sentBody = () => applications.updateApplication.mock.calls[0]?.[1];

  it("sends only what changed", async () => {
    const user = openEdit();
    expect(save()).toBeDisabled();

    await type(user, "Guardian phone", "0300 7654321");
    await user.click(save());

    await waitFor(() => {
      expect(applications.updateApplication).toHaveBeenCalledTimes(1);
    });
    expect(sentBody()).toEqual({ guardian_phone: "0300 7654321" });
  });

  it("saves another field of a submitted application whose required answer is missing", async () => {
    const user = openEdit({ record: { ...stored, status: "submitted" } });

    await type(user, "Guardian phone", "0300 7654321");
    await user.click(save());

    await waitFor(() => {
      expect(sentBody()).toEqual({ guardian_phone: "0300 7654321" });
    });
  });

  it("asks for the required answers once an answer of a submitted application changes", async () => {
    const user = openEdit({ record: { ...stored, status: "submitted" } });

    await type(user, "Siblings here", "3");
    await user.click(save());

    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(applications.updateApplication).not.toHaveBeenCalled();

    await type(user, "Previous school", "Little Stars");
    await user.click(save());

    await waitFor(() => {
      expect(sentBody()).toEqual({
        form_data: { previous_school: "Little Stars", shift: "Morning", siblings: 3 },
      });
    });
  });

  it("keeps a saved class and answer no longer offered, marked, and doesn't send them", async () => {
    mockFetchClasses.mockImplementation((params) =>
      Promise.resolve(
        (params?.isActive
          ? [{ id: CLASS_ID, name: "Grade 1" }]
          : [
              { id: CLASS_ID, name: "Grade 1" },
              { id: OTHER_CLASS_ID, name: "Grade 2" },
            ]) as Awaited<ReturnType<typeof Services.schoolOrganization.fetchClasses>>,
      ),
    );
    const user = openEdit({
      record: { ...stored, class_id: OTHER_CLASS_ID, form_data: { shift: "Night" } },
    });

    await waitFor(() => {
      expect(select("Class")).toHaveTextContent("Grade 2 (no longer offered)");
    });
    expect(select("Shift")).toHaveTextContent("Night (no longer offered)");

    await type(user, "Applicant name", "Ali Khan");
    await user.click(save());

    await waitFor(() => {
      expect(sentBody()).toEqual({ applicant_name: "Ali Khan" });
    });
  });

  it("doesn't call the saved class withdrawn when the class list can't be read", async () => {
    mockFetchClasses.mockImplementation((params) =>
      params?.isActive
        ? Promise.reject(new Error("offline"))
        : Promise.resolve([{ id: CLASS_ID, name: "Grade 1" }] as Awaited<
            ReturnType<typeof Services.schoolOrganization.fetchClasses>
          >),
    );
    openEdit();

    await waitFor(() => {
      expect(select("Class")).toHaveTextContent(/^Grade 1$/);
    });
  });

  it("edits the fixed fields when the campaign can't be read", async () => {
    const user = openEdit({ campaign: undefined });

    expect(screen.getByText(/its own questions can't be changed here/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Previous school")).not.toBeInTheDocument();

    await user.clear(field("Guardian email"));
    await user.click(save());

    await waitFor(() => {
      expect(sentBody()).toEqual({ guardian_email: "" });
    });
  });

  it("shows why the API refused, and keeps what was typed", async () => {
    applications.updateApplication.mockRejectedValue(
      refusal(422, [
        {
          field: "non_field",
          issue: "A decided or closed application can no longer be edited.",
        },
      ]),
    );
    const user = openEdit();

    await type(user, "Guardian phone", "0300 7654321");
    await user.click(save());

    expect(
      await screen.findByText("A decided or closed application can no longer be edited."),
    ).toBeInTheDocument();
    expect(field("Guardian phone")).toHaveValue("0300 7654321");
  });

  describe("when a colleague saves the application meanwhile", () => {
    const later: ApplicationRecord = {
      ...stored,
      guardian_name: "Sana Raza",
      updated_at: "2026-12-12T09:00:00Z",
    };
    const colleagueSaves = () => {
      // Behind the open dialog, so not clickable as a person would.
      fireEvent.click(screen.getByText("Changed by a colleague"));
    };

    it("takes the change into an untouched form", async () => {
      openEdit({ later });

      colleagueSaves();

      await waitFor(() => {
        expect(field("Guardian name")).toHaveValue("Sana Raza");
      });
    });

    it("keeps the colleague's answer when another one is saved", async () => {
      const user = openEdit({
        later: {
          ...later,
          form_data: { ...(stored.form_data as object), previous_school: "Little Stars" },
        },
      });
      await type(user, "Siblings here", "3");
      colleagueSaves();
      await screen.findByText(/changed somewhere else after you opened it/);

      await user.click(save());

      await waitFor(() => {
        expect(sentBody()).toEqual({
          form_data: { previous_school: "Little Stars", shift: "Morning", siblings: 3 },
        });
      });
    });

    it("takes a new class before the class list has loaded, without blanking it", async () => {
      mockFetchClasses.mockReturnValue(new Promise(() => undefined));
      const user = openEdit({ later: { ...later, class_id: OTHER_CLASS_ID } });

      colleagueSaves();
      await waitFor(() => {
        expect(field("Guardian name")).toHaveValue("Sana Raza");
      });
      expect(save()).toBeDisabled();

      await type(user, "Applicant name", "Ali Khan");
      await user.click(save());
      await waitFor(() => {
        expect(sentBody()).toEqual({ applicant_name: "Ali Khan" });
      });
    });

    it("asks before dropping what was typed", async () => {
      const user = openEdit({ later });
      await type(user, "Guardian phone", "0300 7654321");

      colleagueSaves();

      const notice = await screen.findByText(/changed somewhere else after you opened it/);
      expect(field("Guardian phone")).toHaveValue("0300 7654321");

      await user.click(
        within(notice.closest("[role=alert]") as HTMLElement).getByRole("button", {
          name: "Load the changes",
        }),
      );
      expect(field("Guardian name")).toHaveValue("Sana Raza");
      expect(field("Guardian phone")).toHaveValue(stored.guardian_phone);
    });
  });
});
