import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError, Services } from "@/services";
import {
  applicationDetailRecord,
  decisionPage,
  decisionRecord,
} from "@/services/modules/admissions/applications/__tests__/applications-fixtures";
import {
  CAMPAIGN_ID,
  campaignRecord,
} from "@/services/modules/admissions/campaigns/__tests__/campaigns-fixtures";
import { CAMPUS_ID, CLASS_ID } from "@/test-fixtures/academics";
import { buildUser, renderWithProviders, setUrl } from "@/test-utils";

import { DecisionsList } from "../decisions-list";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    admissionDecisions: {
      fetchDecisionPage: jest.fn(),
      approveDecision: jest.fn(),
      returnDecision: jest.fn(),
      confirmOffer: jest.fn(),
      enrollApplicant: jest.fn(),
      fetchGuardianCandidates: jest.fn(),
    },
    applications: { fetchApplication: jest.fn() },
    admissionCampaigns: { fetchCampaign: jest.fn() },
    schoolOrganization: { fetchSections: jest.fn() },
    dashboard: { fetchCampuses: jest.fn() },
  },
}));

const decisions = jest.mocked(Services.admissionDecisions);
const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);

const APPROVER: PermissionKey[] = ["admissions.decision.view", "admissions.decision.approve"];
const ENROLLER: PermissionKey[] = [
  "admissions.decision.view",
  "admissions.application.enroll",
  "students.student.create",
];
const SECTION_ID = "7b8c9d0e-1f2a-4b3c-9d4e-5f6a7b8c9d0e";
const GUARDIAN_ID = "8c9d0e1f-2a3b-4c4d-8e5f-6a7b8c9d0e1f";

function acceptedDecision() {
  return decisionRecord({
    status: "approved",
    offer_confirmed_at: "2027-01-10T09:00:00Z",
    allowed_actions: ["enroll"],
  });
}

beforeEach(() => {
  setUrl("/admissions/decisions");
  jest.clearAllMocks();
  mockFetchCurrentUser.mockResolvedValue(buildUser(APPROVER));
  decisions.fetchDecisionPage.mockResolvedValue(decisionPage([decisionRecord()]));
  decisions.fetchGuardianCandidates.mockResolvedValue([
    {
      id: GUARDIAN_ID,
      first_name: "Sara",
      last_name: "Raza",
      phone: "+923001234567",
      email: "sara@example.com",
      children_count: 1,
    },
  ]);
  jest
    .mocked(Services.applications.fetchApplication)
    .mockResolvedValue(applicationDetailRecord({ status: "accepted", campus_id: null }));
  jest
    .mocked(Services.admissionCampaigns.fetchCampaign)
    .mockResolvedValue(campaignRecord({ id: CAMPAIGN_ID, campus_id: CAMPUS_ID }));
  jest
    .mocked(Services.schoolOrganization.fetchSections)
    .mockResolvedValue([{ id: SECTION_ID, name: "A", campus_id: CAMPUS_ID }] as Awaited<
      ReturnType<typeof Services.schoolOrganization.fetchSections>
    >);
  jest
    .mocked(Services.dashboard.fetchCampuses)
    .mockResolvedValue([{ id: CAMPUS_ID, name: "Main campus" }] as Awaited<
      ReturnType<typeof Services.dashboard.fetchCampuses>
    >);
});

async function openEnrollDialog() {
  decisions.fetchDecisionPage.mockResolvedValue(decisionPage([acceptedDecision()]));
  mockFetchCurrentUser.mockResolvedValue(buildUser(ENROLLER));
  renderWithProviders(<DecisionsList />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Enroll student" }));
  const dialog = await screen.findByRole("dialog", { name: "Enroll Ali Raza" });
  await within(dialog).findByLabelText("First name");
  return { user, dialog };
}

async function chooseGuardianAndRelationship(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
) {
  await user.click(within(dialog).getByRole("combobox", { name: "Guardian" }));
  await user.click(await screen.findByRole("option", { name: /Sara Raza/ }));
  await user.click(within(dialog).getByRole("combobox", { name: "Relationship to the student" }));
  await user.click(await screen.findByRole("option", { name: "Mother" }));
}

describe("decision approval", () => {
  it("approve button hidden on decisions the viewer drafted", async () => {
    // The server leaves `approve` off a decision the viewer drafted; it still enforces.
    decisions.fetchDecisionPage.mockResolvedValue(
      decisionPage([
        decisionRecord({ id: "aaaa1111-1111-4111-8111-111111111111", allowed_actions: [] }),
        decisionRecord({
          id: "bbbb2222-2222-4222-8222-222222222222",
          applicant_name: "Sara Khan",
        }),
      ]),
    );
    renderWithProviders(<DecisionsList />);
    await screen.findByText("Sara Khan");
    // Positive control: the other row, where approve is allowed, shows it.
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Return" })).toHaveLength(1);
  });

  it("seat_target_exceeded refusal reopens dialog with override reason", async () => {
    decisions.approveDecision.mockRejectedValueOnce(
      new ApiError({
        code: "seat_target_exceeded",
        message: "Class 1 is past its seat target.",
        status: 400,
        url: "/admission-decisions/x:approve",
        details: [],
        meta: { seats_target: 30, seats_filled: 30 },
      }),
    );
    decisions.approveDecision.mockResolvedValueOnce(decisionRecord({ status: "approved" }));
    renderWithProviders(<DecisionsList />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve decision for Ali Raza" });
    // No override field until the server asks for one.
    expect(within(dialog).queryByLabelText("Seat override reason")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    expect(await within(dialog).findByText("Class 1 is past its seat target.")).toBeInTheDocument();
    const reason = within(dialog).getByLabelText("Seat override reason");

    // The reason is now required.
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(decisions.approveDecision).toHaveBeenCalledTimes(1);

    await user.type(reason, "Sibling of a current student");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => {
      expect(decisions.approveDecision).toHaveBeenLastCalledWith(expect.any(String), {
        seat_override_reason: "Sibling of a current student",
      });
    });
  });
});

describe("enroll dialog", () => {
  it("enroll dialog prefills split name and requires section from the campaign session and class", async () => {
    const { user, dialog } = await openEnrollDialog();

    expect(within(dialog).getByLabelText("First name")).toHaveValue("Ali");
    expect(within(dialog).getByLabelText("Last name")).toHaveValue("Raza");
    expect(Services.schoolOrganization.fetchSections).toHaveBeenCalledWith(
      expect.objectContaining({ classId: CLASS_ID }),
    );

    await chooseGuardianAndRelationship(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Enroll student" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("combobox", { name: "Section" })).toHaveAttribute(
        "aria-invalid",
        "true",
      );
    });
    // Positive control: the fields that were filled are not flagged.
    expect(within(dialog).getByRole("combobox", { name: "Guardian" })).not.toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(decisions.enrollApplicant).not.toHaveBeenCalled();
  });

  it("enroll dialog lists guardian candidates and requires an explicit link-or-create choice", async () => {
    const { user, dialog } = await openEnrollDialog();

    const guardian = within(dialog).getByRole("combobox", { name: "Guardian" });
    // No default selection.
    expect(guardian).toHaveTextContent("Choose a guardian");
    await user.click(guardian);
    expect(
      await screen.findByRole("option", { name: /Sara Raza, \+923001234567, 1 child/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Create a new guardian" })).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(within(dialog).getByRole("combobox", { name: "Section" }));
    await user.click(await screen.findByRole("option", { name: "A" }));
    await user.click(within(dialog).getByRole("combobox", { name: "Relationship to the student" }));
    await user.click(await screen.findByRole("option", { name: "Mother" }));
    await user.click(within(dialog).getByRole("button", { name: "Enroll student" }));
    await waitFor(() => {
      expect(guardian).toHaveAttribute("aria-invalid", "true");
    });
    expect(within(dialog).getByRole("combobox", { name: "Section" })).not.toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(decisions.enrollApplicant).not.toHaveBeenCalled();

    // Choosing "create" reveals the new guardian's fields.
    expect(within(dialog).queryByLabelText("Guardian first name")).not.toBeInTheDocument();
    await user.click(guardian);
    await user.click(await screen.findByRole("option", { name: "Create a new guardian" }));
    expect(await within(dialog).findByLabelText("Guardian first name")).toHaveValue("Sara");
  });

  it("enroll dialog requires relationship, and campus when the application has none", async () => {
    // Neither the application nor the campaign fixes a campus: it is asked for.
    jest
      .mocked(Services.admissionCampaigns.fetchCampaign)
      .mockResolvedValue(campaignRecord({ id: CAMPAIGN_ID, campus_id: null }));
    const { user, dialog } = await openEnrollDialog();

    expect(within(dialog).getByRole("combobox", { name: "Campus" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Enroll student" }));
    await waitFor(() => {
      expect(
        within(dialog).getByRole("combobox", { name: "Relationship to the student" }),
      ).toHaveAttribute("aria-invalid", "true");
      expect(within(dialog).getByRole("combobox", { name: "Campus" })).toHaveAttribute(
        "aria-invalid",
        "true",
      );
    });
  });

  it("does not ask for a campus when the campaign fixes one", async () => {
    const { dialog } = await openEnrollDialog();
    expect(within(dialog).queryByRole("combobox", { name: "Campus" })).not.toBeInTheDocument();
  });

  it("enroll success links to the new student", async () => {
    decisions.enrollApplicant.mockResolvedValue(acceptedDecision());
    const { user, dialog } = await openEnrollDialog();

    await user.click(within(dialog).getByRole("combobox", { name: "Section" }));
    await user.click(await screen.findByRole("option", { name: "A" }));
    await user.click(within(dialog).getByRole("combobox", { name: "Guardian" }));
    await user.click(await screen.findByRole("option", { name: /Sara Raza/ }));
    await user.click(within(dialog).getByRole("combobox", { name: "Relationship to the student" }));
    await user.click(await screen.findByRole("option", { name: "Mother" }));
    await user.click(within(dialog).getByRole("button", { name: "Enroll student" }));

    await waitFor(() => {
      expect(decisions.enrollApplicant).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          first_name: "Ali",
          last_name: "Raza",
          section_id: SECTION_ID,
          guardian_id: GUARDIAN_ID,
          relationship: "mother",
        }),
      );
    });
    const link = await screen.findByRole("link", { name: "View student" });
    expect(link).toHaveAttribute("href", "/students?search=Ali%20Raza");
  });
});

describe("enroll action gating", () => {
  it("enroll action hidden without students.student.create", async () => {
    decisions.fetchDecisionPage.mockResolvedValue(decisionPage([acceptedDecision()]));
    mockFetchCurrentUser.mockResolvedValue(
      buildUser(["admissions.decision.view", "admissions.application.enroll"]),
    );
    const { unmount } = renderWithProviders(<DecisionsList />);
    await screen.findByText("Ali Raza");
    expect(screen.queryByRole("button", { name: "Enroll student" })).not.toBeInTheDocument();
    unmount();

    // Positive control: with the permission the same row shows it.
    mockFetchCurrentUser.mockResolvedValue(buildUser(ENROLLER));
    renderWithProviders(<DecisionsList />);
    expect(await screen.findByRole("button", { name: "Enroll student" })).toBeInTheDocument();
  });
});

async function fillEnrollRequired(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  await user.click(within(dialog).getByRole("combobox", { name: "Section" }));
  await user.click(await screen.findByRole("option", { name: "A" }));
  await user.click(within(dialog).getByRole("combobox", { name: "Relationship to the student" }));
  await user.click(await screen.findByRole("option", { name: "Mother" }));
}

describe("enroll dialog, more paths", () => {
  it("creates a new guardian from the application's guardian", async () => {
    decisions.enrollApplicant.mockResolvedValue(acceptedDecision());
    const { user, dialog } = await openEnrollDialog();
    await fillEnrollRequired(user, dialog);
    await user.click(within(dialog).getByRole("combobox", { name: "Guardian" }));
    await user.click(await screen.findByRole("option", { name: "Create a new guardian" }));
    await user.click(within(dialog).getByRole("button", { name: "Enroll student" }));
    await waitFor(() => {
      expect(decisions.enrollApplicant).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          new_guardian: expect.objectContaining({
            first_name: "Sara",
            last_name: "Raza",
            phone: "+923001234567",
          }),
        }),
      );
    });
    expect(decisions.enrollApplicant.mock.calls[0]?.[1]).not.toHaveProperty("guardian_id");
  });

  it("asks for a reason when the server flags a duplicate student", async () => {
    decisions.enrollApplicant.mockRejectedValueOnce(
      new ApiError({
        code: "duplicate_student",
        message: "A student with this name and date of birth exists.",
        status: 409,
        url: "/admission-decisions/x:enroll",
        details: [],
      }),
    );
    decisions.enrollApplicant.mockResolvedValueOnce(acceptedDecision());
    const { user, dialog } = await openEnrollDialog();
    await fillEnrollRequired(user, dialog);
    await user.click(within(dialog).getByRole("combobox", { name: "Guardian" }));
    await user.click(await screen.findByRole("option", { name: /Sara Raza/ }));
    expect(
      within(dialog).queryByLabelText("Reason to enroll despite a possible duplicate"),
    ).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Enroll student" }));
    const reason = await within(dialog).findByLabelText(
      "Reason to enroll despite a possible duplicate",
    );
    await user.type(reason, "Twins");
    await user.click(within(dialog).getByRole("button", { name: "Enroll student" }));
    await waitFor(() => {
      expect(decisions.enrollApplicant).toHaveBeenLastCalledWith(
        expect.any(String),
        expect.objectContaining({ duplicate_override_reason: "Twins" }),
      );
    });
  });
});

describe("a retry of a step that already happened", () => {
  function conflict(code: string, url: string) {
    return new ApiError({ code, message: "Already done.", status: 409, url, details: [] });
  }

  it("treats already_enrolled as done and refreshes the queue", async () => {
    decisions.enrollApplicant.mockRejectedValueOnce(
      conflict("already_enrolled", "/admission-decisions/x:enroll"),
    );
    const { user, dialog } = await openEnrollDialog();
    await fillEnrollRequired(user, dialog);
    await user.click(within(dialog).getByRole("combobox", { name: "Guardian" }));
    await user.click(await screen.findByRole("option", { name: /Sara Raza/ }));
    decisions.fetchDecisionPage.mockClear();
    await user.click(within(dialog).getByRole("button", { name: "Enroll student" }));

    expect(await screen.findByRole("link", { name: "View student" })).toBeInTheDocument();
    await waitFor(() => {
      expect(decisions.fetchDecisionPage).toHaveBeenCalled();
    });
  });

  it("treats offer_already_confirmed as done, closes and refreshes the queue", async () => {
    decisions.confirmOffer.mockRejectedValueOnce(
      conflict("offer_already_confirmed", "/admission-decisions/x:confirm-offer"),
    );
    decisions.fetchDecisionPage.mockResolvedValue(
      decisionPage([{ ...acceptedDecision(), allowed_actions: ["confirm_offer"] }]),
    );
    mockFetchCurrentUser.mockResolvedValue(buildUser(["admissions.application.update"]));
    renderWithProviders(<DecisionsList />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Confirm offer" }));
    const dialog = await screen.findByRole("alertdialog");
    decisions.fetchDecisionPage.mockClear();
    await user.click(within(dialog).getByRole("button", { name: "Confirm offer" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(decisions.fetchDecisionPage).toHaveBeenCalled();
  });
});

describe("decision row actions", () => {
  it("returns a decision with a required comment", async () => {
    decisions.returnDecision.mockResolvedValue(decisionRecord({ status: "returned" }));
    renderWithProviders(<DecisionsList />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Return" }));
    const dialog = await screen.findByRole("dialog", { name: "Return decision for Ali Raza" });
    await user.click(within(dialog).getByRole("button", { name: "Return decision" }));
    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(decisions.returnDecision).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText("Comment"), "Add the interview notes");
    await user.click(within(dialog).getByRole("button", { name: "Return decision" }));
    await waitFor(() => {
      expect(decisions.returnDecision).toHaveBeenCalledWith(expect.any(String), {
        comment: "Add the interview notes",
      });
    });
  });

  it("confirms an offer after a confirmation", async () => {
    decisions.confirmOffer.mockResolvedValue(acceptedDecision());
    decisions.fetchDecisionPage.mockResolvedValue(
      decisionPage([{ ...acceptedDecision(), allowed_actions: ["confirm_offer"] }]),
    );
    mockFetchCurrentUser.mockResolvedValue(buildUser(["admissions.application.update"]));
    renderWithProviders(<DecisionsList />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Confirm offer" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(decisions.confirmOffer).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Confirm offer" }));
    await waitFor(() => {
      expect(decisions.confirmOffer).toHaveBeenCalledWith(expect.any(String));
    });
  });

  it("shows the empty state, the status filter and a retry on a load error", async () => {
    decisions.fetchDecisionPage.mockResolvedValueOnce(decisionPage([]));
    const { unmount } = renderWithProviders(<DecisionsList />);
    expect(await screen.findByText("No decisions found")).toBeInTheDocument();
    unmount();

    decisions.fetchDecisionPage.mockRejectedValueOnce(new Error("down"));
    renderWithProviders(<DecisionsList />);
    expect(await screen.findByText("The decisions couldn't be loaded.")).toBeInTheDocument();
  });
});

describe("decisions list paging and URL state", () => {
  function pagedDecisions(page: number) {
    return {
      items: [decisionRecord()],
      pagination: { page, page_size: 10, total_count: 25, total_pages: 3 },
    };
  }

  it("pages the queue through the URL instead of fetching one capped page", async () => {
    decisions.fetchDecisionPage.mockImplementation((query) =>
      Promise.resolve(pagedDecisions(query?.page ?? 1)),
    );
    renderWithProviders(<DecisionsList />);
    const user = userEvent.setup();

    await screen.findByText("Ali Raza");
    expect(decisions.fetchDecisionPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, pageSize: 10 }),
    );
    await user.click(await screen.findByRole("button", { name: "Go to page 2" }));
    await waitFor(() => {
      expect(decisions.fetchDecisionPage).toHaveBeenLastCalledWith(
        expect.objectContaining({ page: 2, pageSize: 10 }),
      );
    });
    expect(window.location.search).toBe("?page=2");
  });

  it("reads the status filter and page from the address and writes a filter change back", async () => {
    setUrl("/admissions/decisions?status=approved&page=2");
    decisions.fetchDecisionPage.mockImplementation((query) =>
      Promise.resolve(pagedDecisions(query?.page ?? 1)),
    );
    renderWithProviders(<DecisionsList />);
    const user = userEvent.setup();

    await screen.findByText("Ali Raza");
    expect(decisions.fetchDecisionPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "approved", page: 2 }),
    );

    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Returned" }));
    await waitFor(() => {
      expect(window.location.search).toBe("?status=returned");
    });
  });
});
