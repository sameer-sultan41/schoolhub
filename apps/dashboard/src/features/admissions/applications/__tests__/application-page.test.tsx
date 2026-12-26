import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError, Services } from "@/services";
import {
  applicationDetailRecord,
  applicationRecord,
  APPLICATION_ID,
  decisionPage,
  decisionRecord,
  DOCUMENT_ID,
  documentPage,
  documentRecord,
  interviewPage,
  interviewRecord,
  OTHER_APPLICATION_ID,
} from "@/services/modules/admissions/applications/__tests__/applications-fixtures";
import {
  CAMPAIGN_ID,
  campaignRecord,
} from "@/services/modules/admissions/campaigns/__tests__/campaigns-fixtures";
import { CLASS_ID } from "@/test-fixtures/academics";
import { buildUser, refetchAll, renderWithClient, renderWithProviders, setUrl } from "@/test-utils";

import { ApplicationPage } from "../application-page";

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
    applications: {
      fetchApplication: jest.fn(),
      updateApplication: jest.fn(),
      submitApplication: jest.fn(),
      reviewApplication: jest.fn(),
      withdrawApplication: jest.fn(),
      reissueApplicationToken: jest.fn(),
    },
    admissionCampaigns: { fetchCampaign: jest.fn() },
    applicationDocuments: {
      fetchApplicationDocumentPage: jest.fn(),
      attachApplicationDocument: jest.fn(),
      fetchApplicationDocumentDownload: jest.fn(),
      verifyApplicationDocument: jest.fn(),
      rejectApplicationDocument: jest.fn(),
    },
    interviews: { fetchInterviewPage: jest.fn() },
    admissionDecisions: { fetchDecisionPage: jest.fn(), draftDecision: jest.fn() },
    files: { uploadFile: jest.fn() },
    schoolOrganization: { fetchClasses: jest.fn() },
    dashboard: { fetchCampuses: jest.fn().mockResolvedValue([]) },
  },
}));

const applications = jest.mocked(Services.applications);
const documents = jest.mocked(Services.applicationDocuments);
const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);

const ALL_KEYS: PermissionKey[] = [
  "admissions.application.view",
  "admissions.application.update",
  "admissions.application-document.verify",
  "admissions.interview.view",
  "admissions.decision.view",
  "admissions.decision.create",
];

function userWith(...extra: PermissionKey[]): AuthenticatedUser {
  return buildUser([...ALL_KEYS, ...extra]);
}

/** The `campaignRecord()` form with its one question required, a birth certificate required,
 * and a window that is open for any date a test runs on. */
function openCampaign(overrides: Parameters<typeof campaignRecord>[0] = {}) {
  return campaignRecord({
    id: CAMPAIGN_ID,
    status: "open",
    start_date: "2020-01-01",
    end_date: "2099-12-31",
    form_schema: {
      fields: [{ key: "previous_school", label: "Previous school", type: "text", required: true }],
    },
    required_documents: ["birth_certificate"],
    ...overrides,
  });
}

beforeEach(() => {
  setUrl(`/admissions/applications/${APPLICATION_ID}`);
  jest.clearAllMocks();
  mockFetchCurrentUser.mockResolvedValue(userWith());
  applications.fetchApplication.mockResolvedValue(applicationDetailRecord());
  jest.mocked(Services.admissionCampaigns.fetchCampaign).mockResolvedValue(openCampaign());
  documents.fetchApplicationDocumentPage.mockResolvedValue(
    documentPage([documentRecord({ verification_status: "verified" })]),
  );
  jest.mocked(Services.interviews.fetchInterviewPage).mockResolvedValue(interviewPage([]));
  jest.mocked(Services.admissionDecisions.fetchDecisionPage).mockResolvedValue(decisionPage([]));
  jest
    .mocked(Services.schoolOrganization.fetchClasses)
    .mockResolvedValue([{ id: CLASS_ID, name: "Grade 1" }] as Awaited<
      ReturnType<typeof Services.schoolOrganization.fetchClasses>
    >);
});

async function renderPage() {
  renderWithProviders(<ApplicationPage applicationId={APPLICATION_ID} />);
  await screen.findByRole("heading", { name: "Ali Raza" });
  return userEvent.setup();
}

const REVIEW_ACTIONS = ["review", "withdraw", "reissue_token"];
const DECISION_ACTIONS = ["draft_decision", "withdraw", "reissue_token"];
const ACTION_NAMES = [
  "Submit application",
  "Start review",
  "Withdraw application",
  "Draft decision",
  "Reissue tracking link",
];

describe("application actions", () => {
  it("actions offered match what the server allows", async () => {
    // A draft: submit, withdraw and reissue, no review and no decision.
    await renderPage();
    expect(await screen.findByRole("button", { name: "Submit application" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Withdraw application" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reissue tracking link" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start review" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Draft decision" })).not.toBeInTheDocument();
  });

  it("offers review on a submitted application and not submit", async () => {
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({ status: "submitted", allowed_actions: REVIEW_ACTIONS }),
    );
    await renderPage();
    expect(await screen.findByRole("button", { name: "Start review" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit application" })).not.toBeInTheDocument();
  });

  it("offers only what the server lists, whatever the status", async () => {
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({
        status: "submitted",
        allowed_actions: ["withdraw", "reissue_token"],
      }),
    );
    await renderPage();
    expect(await screen.findByRole("button", { name: "Withdraw application" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start review" })).not.toBeInTheDocument();
  });

  it("offers a decision on a complete application under review", async () => {
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({ status: "under_review", allowed_actions: DECISION_ACTIONS }),
    );
    await renderPage();
    expect(await screen.findByRole("button", { name: "Draft decision" })).toBeInTheDocument();
    expect(screen.queryByText("Missing before a decision")).not.toBeInTheDocument();
  });

  it("offers no decision while incomplete, and lists what the server says is missing", async () => {
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({
        status: "under_review",
        allowed_actions: DECISION_ACTIONS,
        missing: ["guardian_phone", "form_data.previous_school", "documents.birth_certificate"],
      }),
    );
    await renderPage();

    const missing = await screen.findByRole("region", { name: "Missing before a decision" });
    expect(within(missing).getByText("Guardian phone")).toBeInTheDocument();
    expect(within(missing).getByText("Previous school")).toBeInTheDocument();
    expect(within(missing).getByText("Birth certificate (verified)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Draft decision" })).not.toBeInTheDocument();
    // The other actions of the state are still offered.
    expect(screen.getByRole("button", { name: "Withdraw application" })).toBeInTheDocument();
  });

  it.each(["rejected", "enrolled"] as const)(
    "offers only a new tracking link on a %s application",
    async (status) => {
      applications.fetchApplication.mockResolvedValue(
        applicationDetailRecord({ status, allowed_actions: ["reissue_token"] }),
      );
      await renderPage();
      // Positive controls: the permission-gated Interviews tab shows the viewer has loaded, and
      // the one allowed action is offered.
      expect(await screen.findByRole("tab", { name: "Interviews" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Reissue tracking link" })).toBeInTheDocument();
      for (const name of ACTION_NAMES.filter((item) => item !== "Reissue tracking link")) {
        expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
      }
    },
  );

  it("hides every action from a viewer without application.update", async () => {
    mockFetchCurrentUser.mockResolvedValue(
      buildUser(["admissions.application.view", "admissions.interview.view"]),
    );
    await renderPage();
    // Positive control: this tab needs a key the viewer holds, so it appears only once the
    // viewer has loaded; the actions are then absent because of the missing key.
    expect(await screen.findByRole("tab", { name: "Interviews" })).toBeInTheDocument();
    for (const name of ACTION_NAMES) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("starts a review with the application id", async () => {
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({ status: "submitted", allowed_actions: REVIEW_ACTIONS }),
    );
    applications.reviewApplication.mockResolvedValue(applicationRecord({ status: "under_review" }));
    const user = await renderPage();

    await user.click(await screen.findByRole("button", { name: "Start review" }));

    await waitFor(() => {
      expect(applications.reviewApplication).toHaveBeenCalledWith(APPLICATION_ID, {});
    });
  });

  it("withdraw needs a reason and sends it", async () => {
    applications.withdrawApplication.mockResolvedValue(applicationRecord({ status: "withdrawn" }));
    const user = await renderPage();
    await user.click(await screen.findByRole("button", { name: "Withdraw application" }));
    const dialog = await screen.findByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(applications.withdrawApplication).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText("Reason"), "Family moved");
    await user.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => {
      expect(applications.withdrawApplication).toHaveBeenCalledWith(APPLICATION_ID, {
        reason: "Family moved",
      });
    });
  });

  it("submits an on-time draft without a dialog and flags duplicates", async () => {
    applications.submitApplication.mockResolvedValue({
      application: applicationRecord({ status: "submitted" }),
      duplicateIds: [OTHER_APPLICATION_ID],
    });
    const user = await renderPage();

    await user.click(await screen.findByRole("button", { name: "Submit application" }));

    await waitFor(() => {
      expect(applications.submitApplication).toHaveBeenCalledWith(APPLICATION_ID, {});
    });
    const alert = await screen.findByRole("alert");
    expect(
      within(alert).getByRole("link", { name: "Possible duplicate application" }),
    ).toHaveAttribute("href", `/admissions/applications/${OTHER_APPLICATION_ID}`);
  });

  it("shows the server's refusal when a submit fails", async () => {
    applications.submitApplication.mockRejectedValue(
      new ApiError({
        code: "campaign_closed",
        message: "Missing class.",
        status: 400,
        url: `/applications/${APPLICATION_ID}:submit`,
        details: [],
      }),
    );
    const user = await renderPage();
    await user.click(await screen.findByRole("button", { name: "Submit application" }));
    expect(await screen.findByText("Missing class.")).toBeInTheDocument();
  });
});

describe("editing", () => {
  it("offers Edit when the server lists it, and opens the form with the record", async () => {
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({ allowed_actions: ["edit", "withdraw", "reissue_token"] }),
    );
    const user = await renderPage();
    const edit = screen.getByRole("button", { name: "Edit" });
    await waitFor(() => {
      expect(edit).toBeEnabled();
    });

    await user.click(edit);

    const dialog = await screen.findByRole("dialog", { name: "Edit application" });
    expect(within(dialog).getByLabelText("Guardian name")).toHaveValue("Sara Raza");
    expect(within(dialog).getByLabelText("Previous school")).toHaveValue("Little Stars");
  });

  it("offers no Edit once the server stops listing it", async () => {
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({ status: "accepted", allowed_actions: ["withdraw"] }),
    );
    await renderPage();

    expect(await screen.findByRole("button", { name: "Withdraw application" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("hides Edit from a viewer without application.update", async () => {
    mockFetchCurrentUser.mockResolvedValue(
      buildUser(["admissions.application.view", "admissions.interview.view"]),
    );
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({ allowed_actions: ["edit"] }),
    );
    await renderPage();

    // Shown only once the viewer has loaded.
    expect(await screen.findByRole("tab", { name: "Interviews" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("keeps what was typed when a later read of the application fails", async () => {
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({ allowed_actions: ["edit"] }),
    );
    const user = userEvent.setup();
    const { queryClient } = renderWithClient(<ApplicationPage applicationId={APPLICATION_ID} />);
    const edit = await screen.findByRole("button", { name: "Edit" });
    await waitFor(() => {
      expect(edit).toBeEnabled();
    });
    await user.click(edit);
    const name = within(await screen.findByRole("dialog")).getByLabelText("Guardian name");
    await user.type(name, " Khan");

    applications.fetchApplication.mockRejectedValue(new Error("offline"));
    await refetchAll(queryClient);

    expect(name).toBeInTheDocument();
    expect(name).toHaveValue("Sara Raza Khan");
    expect(screen.queryByText("The application couldn't be loaded.")).not.toBeInTheDocument();
  });
});

describe("late applications", () => {
  const lateDraft = () => applicationDetailRecord({ submit_requires_override: true });

  it("late application shows override reason field only for campaign.update holders", async () => {
    applications.fetchApplication.mockResolvedValue(lateDraft());
    applications.submitApplication.mockResolvedValue({
      application: applicationRecord({ status: "submitted" }),
      duplicateIds: [],
    });

    // A holder: the dialog asks for a reason before it submits.
    mockFetchCurrentUser.mockResolvedValue(userWith("admissions.campaign.update"));
    const first = renderWithProviders(<ApplicationPage applicationId={APPLICATION_ID} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Submit application" }));
    const dialog = await screen.findByRole("dialog", { name: "Submit a late application" });
    const confirm = within(dialog).getByRole("button", { name: "Submit late application" });
    expect(confirm).toBeDisabled();
    await user.type(
      within(dialog).getByRole("textbox", { name: "Reason for the late submission" }),
      "Board approved a late seat",
    );
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    await waitFor(() => {
      expect(applications.submitApplication).toHaveBeenCalledWith(APPLICATION_ID, {
        override_reason: "Board approved a late seat",
      });
    });
    first.unmount();

    // Not a holder: no reason field anywhere, and submitting is blocked with the reason.
    applications.submitApplication.mockClear();
    mockFetchCurrentUser.mockResolvedValue(userWith());
    renderWithProviders(<ApplicationPage applicationId={APPLICATION_ID} />);
    const blocked = await screen.findByRole("button", { name: "Submit application" });
    expect(blocked).toBeDisabled();
    expect(
      screen.getByText(
        "This campaign is closed to applications. Only a campaign manager can submit late.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Reason for the late submission" }),
    ).not.toBeInTheDocument();
    expect(applications.submitApplication).not.toHaveBeenCalled();
  });

  it("offers no override when the server says none is needed, even for a closed campaign", async () => {
    // An archived campaign cannot be reopened by an override: the server says so.
    jest
      .mocked(Services.admissionCampaigns.fetchCampaign)
      .mockResolvedValue(openCampaign({ status: "archived" }));
    mockFetchCurrentUser.mockResolvedValue(userWith("admissions.campaign.update"));
    applications.submitApplication.mockResolvedValue({
      application: applicationRecord({ status: "submitted" }),
      duplicateIds: [],
    });
    const user = await renderPage();

    await user.click(await screen.findByRole("button", { name: "Submit application" }));

    await waitFor(() => {
      expect(applications.submitApplication).toHaveBeenCalledWith(APPLICATION_ID, {});
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("tracking link", () => {
  it("reissue token shows link and QR once and warns the old link stops working", async () => {
    applications.reissueApplicationToken.mockResolvedValue({
      token: "tok_once_123",
      tracking_url: "https://city-school.schoolhub.test/admissions/track#t=tok_once_123",
    });
    const user = await renderPage();

    await user.click(await screen.findByRole("button", { name: "Reissue tracking link" }));
    // The warning comes before the old link is cut off.
    const confirmDialog = await screen.findByRole("alertdialog");
    expect(within(confirmDialog).getByText(/old link stops working/i)).toBeInTheDocument();
    expect(applications.reissueApplicationToken).not.toHaveBeenCalled();
    await user.click(within(confirmDialog).getByRole("button", { name: "Reissue link" }));

    const dialog = await screen.findByRole("dialog", { name: "New tracking link" });
    expect(
      within(dialog).getByDisplayValue(
        "https://city-school.schoolhub.test/admissions/track#t=tok_once_123",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByTitle("QR code for the tracking link")).toBeInTheDocument();
    expect(within(dialog).getByText(/shown once/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/old link stops working/i)).toBeInTheDocument();

    // Closing drops the token: nothing on the page can show it again.
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(screen.queryByDisplayValue(/tok_once_123/)).not.toBeInTheDocument();
    });
    expect(screen.queryByTitle("QR code for the tracking link")).not.toBeInTheDocument();
    expect(applications.reissueApplicationToken).toHaveBeenCalledTimes(1);
  });
});

describe("documents tab", () => {
  async function openDocuments() {
    documents.fetchApplicationDocumentPage.mockResolvedValue(documentPage([documentRecord()]));
    const user = await renderPage();
    await user.click(screen.getByRole("tab", { name: "Documents" }));
    return user;
  }

  it("verifies a pending document", async () => {
    documents.verifyApplicationDocument.mockResolvedValue(
      documentRecord({ verification_status: "verified" }),
    );
    const user = await openDocuments();

    await user.click(await screen.findByRole("button", { name: "Verify Birth certificate" }));

    await waitFor(() => {
      expect(documents.verifyApplicationDocument).toHaveBeenCalledWith(DOCUMENT_ID);
    });
  });

  it("disables the file link while its download is being fetched", async () => {
    documents.fetchApplicationDocumentDownload.mockReturnValue(new Promise(() => undefined));
    const user = await openDocuments();

    const link = await screen.findByRole("button", { name: "birth-certificate.pdf" });
    expect(link).toBeEnabled();
    await user.click(link);

    await waitFor(() => {
      expect(link).toBeDisabled();
    });
  });

  it("reject document requires reason", async () => {
    documents.rejectApplicationDocument.mockResolvedValue(
      documentRecord({ verification_status: "rejected", rejection_reason: "Blurry scan" }),
    );
    const user = await openDocuments();

    await user.click(await screen.findByRole("button", { name: "Reject Birth certificate" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject document" });
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));

    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(documents.rejectApplicationDocument).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText("Reason"), "Blurry scan");
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));
    await waitFor(() => {
      expect(documents.rejectApplicationDocument).toHaveBeenCalledWith(DOCUMENT_ID, {
        reason: "Blurry scan",
      });
    });
  });

  it("hides verify, reject and upload from a viewer without the verify key", async () => {
    mockFetchCurrentUser.mockResolvedValue(
      buildUser(["admissions.application.view", "admissions.application.update"]),
    );
    const user = await openDocuments();
    // Positive control: the document is listed.
    expect(await screen.findByText("birth-certificate.pdf")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Verify Birth certificate" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reject Birth certificate" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Upload document" })).not.toBeInTheDocument();
    expect(user).toBeDefined();
  });

  it("shows a rejected document's reason and offers no second verdict", async () => {
    documents.fetchApplicationDocumentPage.mockResolvedValue(
      documentPage([
        documentRecord({ verification_status: "rejected", rejection_reason: "Blurry scan" }),
      ]),
    );
    const user = await renderPage();
    await user.click(screen.getByRole("tab", { name: "Documents" }));
    expect(await screen.findByText("Blurry scan")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Verify Birth certificate" }),
    ).not.toBeInTheDocument();
  });

  it("staff upload attaches the uploaded file to the application", async () => {
    documents.fetchApplicationDocumentPage.mockResolvedValue(documentPage([]));
    jest.mocked(Services.files.uploadFile).mockResolvedValue("file-uploaded-1");
    documents.attachApplicationDocument.mockResolvedValue(documentRecord());
    const user = await renderPage();
    await user.click(screen.getByRole("tab", { name: "Documents" }));
    await user.click(await screen.findByRole("button", { name: "Upload document" }));
    const dialog = await screen.findByRole("dialog", { name: "Upload document" });

    await user.click(within(dialog).getByRole("combobox", { name: "Document type" }));
    await user.click(await screen.findByRole("option", { name: "Birth certificate" }));
    const file = new File(["%PDF"], "bc.pdf", { type: "application/pdf" });
    await user.upload(within(dialog).getByLabelText("File"), file);
    await waitFor(() => {
      expect(Services.files.uploadFile).toHaveBeenCalledWith(
        file,
        "admissions.application-document",
      );
    });
    await user.click(await within(dialog).findByRole("button", { name: "Attach" }));

    await waitFor(() => {
      expect(documents.attachApplicationDocument).toHaveBeenCalledWith({
        application_id: APPLICATION_ID,
        document_type: "birth_certificate",
        title: "",
        file_id: "file-uploaded-1",
      });
    });
  });
});

describe("interviews and decision tabs", () => {
  it("lists the application's interviews, read-only", async () => {
    jest
      .mocked(Services.interviews.fetchInterviewPage)
      .mockResolvedValue(interviewPage([interviewRecord()]));
    const user = await renderPage();
    await user.click(screen.getByRole("tab", { name: "Interviews" }));
    expect(await screen.findByText("Mr Khan")).toBeInTheDocument();
    expect(Services.interviews.fetchInterviewPage).toHaveBeenCalledWith(
      expect.objectContaining({ applicationId: APPLICATION_ID }),
    );
    expect(screen.queryByRole("button", { name: /schedule/i })).not.toBeInTheDocument();
  });

  it("lists the application's decisions", async () => {
    jest
      .mocked(Services.admissionDecisions.fetchDecisionPage)
      .mockResolvedValue(decisionPage([decisionRecord()]));
    const user = await renderPage();
    await user.click(screen.getByRole("tab", { name: "Decision" }));
    expect(await screen.findByText("Strong interview")).toBeInTheDocument();
  });

  it("drafts a decision with its outcome and reason", async () => {
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({ status: "under_review", allowed_actions: DECISION_ACTIONS }),
    );
    jest.mocked(Services.admissionDecisions.draftDecision).mockResolvedValue(decisionRecord());
    const user = await renderPage();

    await user.click(await screen.findByRole("button", { name: "Draft decision" }));
    const dialog = await screen.findByRole("dialog", { name: "Draft a decision" });
    await user.click(within(dialog).getByRole("combobox", { name: "Outcome" }));
    await user.click(await screen.findByRole("option", { name: "Accepted" }));
    await user.type(within(dialog).getByLabelText("Reason"), "Strong interview");
    await user.click(within(dialog).getByRole("button", { name: "Draft decision" }));

    await waitFor(() => {
      expect(Services.admissionDecisions.draftDecision).toHaveBeenCalledWith({
        application_id: APPLICATION_ID,
        decision: "accepted",
        reason: "Strong interview",
      });
    });
  });

  it("hides the decision button from a viewer without decision.create", async () => {
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({ status: "under_review", allowed_actions: DECISION_ACTIONS }),
    );
    mockFetchCurrentUser.mockResolvedValue(
      buildUser(["admissions.application.view", "admissions.application.update"]),
    );
    await renderPage();
    expect(await screen.findByRole("button", { name: "Withdraw application" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Draft decision" })).not.toBeInTheDocument();
  });
});

describe("overview tab", () => {
  it("shows the applicant, the guardian and the campaign form's answers", async () => {
    await renderPage();
    expect(await screen.findByText("Little Stars")).toBeInTheDocument();
    expect(screen.getByText("Previous school")).toBeInTheDocument();
    expect(screen.getByText("Sara Raza")).toBeInTheDocument();
    expect(screen.getByText("Grade 1")).toBeInTheDocument();
  });

  it("shows a yes/no answer in words", async () => {
    applications.fetchApplication.mockResolvedValue(
      applicationDetailRecord({ form_data: { needs_transport: false } }),
    );
    jest.mocked(Services.admissionCampaigns.fetchCampaign).mockResolvedValue(
      openCampaign({
        form_schema: {
          fields: [{ key: "needs_transport", label: "Needs transport", type: "boolean" }],
        },
      }),
    );
    await renderPage();

    expect((await screen.findByText("Needs transport")).nextElementSibling).toHaveTextContent("No");
  });

  it("says the application does not exist or is not the school's on a 404", async () => {
    applications.fetchApplication.mockRejectedValue(
      new ApiError({
        code: "not_found_test",
        message: "Not found.",
        status: 404,
        url: `/applications/${APPLICATION_ID}`,
        details: [],
      }),
    );
    renderWithProviders(<ApplicationPage applicationId={APPLICATION_ID} />);
    expect(
      await screen.findByText("This application doesn't exist or isn't in your school."),
    ).toBeInTheDocument();
    expect(screen.queryByText("The application couldn't be loaded.")).not.toBeInTheDocument();
  });

  it("shows a load error, not the not-found message, when the read fails", async () => {
    applications.fetchApplication.mockRejectedValue(new Error("network down"));
    renderWithProviders(<ApplicationPage applicationId={APPLICATION_ID} />);
    expect(await screen.findByText("The application couldn't be loaded.")).toBeInTheDocument();
    expect(
      screen.queryByText("This application doesn't exist or isn't in your school."),
    ).not.toBeInTheDocument();
  });
});
