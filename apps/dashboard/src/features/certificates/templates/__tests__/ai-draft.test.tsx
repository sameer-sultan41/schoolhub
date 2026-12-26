import { useState } from "react";
import { ApiError } from "@schoolhub/api-client";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";

import type { CertificateDraftResult } from "@/services";
import {
  certificateDraft,
  certificateTemplate,
  TEMPLATE_ID,
} from "@/services/modules/certificates/__tests__/certificates-fixtures";

import { NewTemplate } from "../editor/new-template";
import { TemplatePage } from "../editor/template-page";
import {
  ADMIN,
  asUser,
  button,
  createTemplate,
  draftTemplateWithAi,
  fetchTemplate,
  openTemplate,
  refusal,
  renderScreen,
  savedContent,
  stubCertificates,
  updateTemplate,
  VIEWER,
  wording,
} from "./certificates-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>("./certificates-services-mock")
    .certificatesServicesMock(),
);

const REQUEST = "A leaving certificate for a pupil moving abroad";
const DRAFT = certificateDraft();
const EXISTING = certificateTemplate().body_html;
const CHECK_IT = "Check the wording and fields before you save them.";
const OFF = /Drafting with AI isn't switched on for your school/;
const NEAR_LIMIT = "The school is close to its AI usage limit for this month.";

type User = Awaited<ReturnType<typeof renderScreen>>;

const instructions = () =>
  screen.getByRole("textbox", { name: "What should the certificate say?" });

const draftButton = () => screen.queryByRole("button", { name: "Draft with AI" });

async function askForDraft(user: User) {
  fireEvent.change(instructions(), { target: { value: REQUEST } });
  await user.click(button("Draft with AI"));
}

function moduleDisabled() {
  return new ApiError({
    code: "module_disabled",
    message: "This module is not enabled for your school.",
    status: 403,
    url: "/document-templates:draft-with-ai",
  });
}

beforeEach(() => {
  stubCertificates(`/certificates/templates/${TEMPLATE_ID}`);
  draftTemplateWithAi.mockResolvedValue({ draft: DRAFT, budgetWarning: false });
});

describe("drafting a certificate with AI", () => {
  it("fills in the wording and its fields, labelled as a draft, and saves nothing", async () => {
    const user = await openTemplate({ body_html: "", merge_fields: [] });
    expect(button("Draft with AI")).toBeDisabled();

    await askForDraft(user);

    await waitFor(() => {
      expect(wording()).toHaveValue(DRAFT.body_html);
    });
    expect(screen.getByText("AI draft")).toBeInTheDocument();
    expect(screen.getByText(CHECK_IT)).toBeInTheDocument();
    expect(draftTemplateWithAi).toHaveBeenCalledTimes(1);
    expect(draftTemplateWithAi).toHaveBeenCalledWith({
      category: "character_certificate",
      subject_type: "student",
      locale: "",
      instructions: REQUEST,
    });
    expect(updateTemplate).not.toHaveBeenCalled();
    expect(createTemplate).not.toHaveBeenCalled();
    expect(screen.queryByText(NEAR_LIMIT)).not.toBeInTheDocument();
  });

  it("declares the draft's fields, keeps the user's own, and drops the label once saved", async () => {
    const reason = {
      key: "manual.reason",
      label: "Reason",
      source: "manual" as const,
      required: true,
      requester_may_fill: true,
    };
    const user = await openTemplate({ body_html: "", merge_fields: [reason] });
    const saved = certificateTemplate({ body_html: DRAFT.body_html });
    updateTemplate.mockResolvedValue(saved);
    fetchTemplate.mockResolvedValue(saved);

    await askForDraft(user);
    await screen.findByText("AI draft");
    await user.click(button("Save draft"));

    await waitFor(() => {
      expect(screen.queryByText("AI draft")).not.toBeInTheDocument();
    });
    expect(savedContent()?.body_html).toBe(DRAFT.body_html);
    expect(
      savedContent()
        ?.merge_fields.map((field) => field.key)
        .sort(),
    ).toEqual(["manual.destination", "manual.reason", "student.name"]);
  });

  it("doesn't label what is typed after the draft was saved", async () => {
    const user = await openTemplate({ body_html: "", merge_fields: [] });
    const saved = certificateTemplate({
      body_html: DRAFT.body_html,
      updated_at: "2026-12-03T08:00:00Z",
    });
    updateTemplate.mockResolvedValue(saved);
    fetchTemplate.mockResolvedValue(saved);
    await askForDraft(user);
    await screen.findByText("AI draft");
    await user.click(button("Save draft"));
    await waitFor(() => {
      expect(button("Save draft")).toBeDisabled();
    });

    fireEvent.change(wording(), { target: { value: "<p>Written by hand.</p>" } });

    expect(button("Save draft")).toBeEnabled();
    expect(screen.queryByText("AI draft")).not.toBeInTheDocument();
  });

  it("asks before replacing wording, and cancelling leaves it alone", async () => {
    const user = await openTemplate();

    await askForDraft(user);
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("Replace the wording?")).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(draftTemplateWithAi).not.toHaveBeenCalled();
    expect(wording()).toHaveValue(EXISTING);
    expect(instructions()).toHaveValue(REQUEST);
  });

  it("replaces the wording once the user agrees", async () => {
    const user = await openTemplate();

    await askForDraft(user);
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Replace" }));

    await waitFor(() => {
      expect(wording()).toHaveValue(DRAFT.body_html);
    });
  });

  it("keeps the wording and the instructions when the draft fails", async () => {
    draftTemplateWithAi.mockRejectedValue(new Error("network"));
    const user = await openTemplate();

    await askForDraft(user);
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Replace" }));

    expect(await screen.findByText("The draft couldn't be written. Try again.")).toBeVisible();
    expect(wording()).toHaveValue(EXISTING);
    expect(instructions()).toHaveValue(REQUEST);
    expect(screen.queryByText("AI draft")).not.toBeInTheDocument();
    expect(button("Draft with AI")).toBeEnabled();
  });

  it("shows why the server refused the request", async () => {
    const issue = "A transfer certificate is for a student.";
    draftTemplateWithAi.mockRejectedValue(refusal("subject_type", issue));
    const user = await openTemplate({ body_html: "" });

    await askForDraft(user);

    expect(await screen.findByText(issue)).toBeInTheDocument();
    expect(instructions()).toHaveValue(REQUEST);
  });

  it("locks the form while the draft is being written", async () => {
    let finish: (result: CertificateDraftResult) => void = () => undefined;
    draftTemplateWithAi.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const user = await openTemplate({ body_html: "" });
    await user.type(screen.getByRole("textbox", { name: "Name" }), " letter");
    expect(button("Save draft")).toBeEnabled();

    await askForDraft(user);

    await waitFor(() => {
      expect(wording()).toBeDisabled();
    });
    expect(button("Save draft")).toBeDisabled();
    act(() => {
      finish({ draft: DRAFT, budgetWarning: false });
    });
    await waitFor(() => {
      expect(wording()).toBeEnabled();
    });
    expect(button("Save draft")).toBeEnabled();
  });

  it("warns when the school is close to its AI limit", async () => {
    draftTemplateWithAi.mockResolvedValue({ draft: DRAFT, budgetWarning: true });
    const user = await openTemplate({ body_html: "" });

    await askForDraft(user);

    expect(await screen.findByText(NEAR_LIMIT)).toBeInTheDocument();
  });

  it("drops the label when a starter replaces the draft on a new template", async () => {
    const user = await renderScreen(<NewTemplate />);
    await screen.findByRole("textbox", { name: "Wording" });

    await askForDraft(user);
    await screen.findByText("AI draft");
    await user.click(await screen.findByRole("button", { name: "Transfer certificate" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Replace" }));

    await waitFor(() => {
      expect(screen.queryByText("AI draft")).not.toBeInTheDocument();
    });
    expect(createTemplate).not.toHaveBeenCalled();
  });
});

describe("who is offered AI drafting", () => {
  it("is taken away once the school turns out to have it switched off", async () => {
    draftTemplateWithAi.mockRejectedValue(moduleDisabled());
    fetchTemplate.mockResolvedValue(certificateTemplate({ body_html: "" }));
    function ReopenedPage() {
      const [visit, setVisit] = useState(1);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setVisit(visit + 1);
            }}
          >
            Reopen
          </button>
          <TemplatePage key={visit} templateId={TEMPLATE_ID} />
        </>
      );
    }
    const user = await renderScreen(<ReopenedPage />);
    await screen.findByRole("textbox", { name: "Wording" });

    await askForDraft(user);
    expect(await screen.findByText(OFF)).toBeInTheDocument();
    expect(draftButton()).not.toBeInTheDocument();
    expect(wording()).toBeEnabled();

    await user.click(button("Reopen"));
    expect(await screen.findByRole("textbox", { name: "Wording" })).toBeEnabled();
    expect(draftButton()).not.toBeInTheDocument();
    expect(screen.queryByText(OFF)).not.toBeInTheDocument();
  });

  it("leaves out a user who edits templates but can't create them", async () => {
    asUser(["certificates.template.view", "certificates.template.update"]);
    await openTemplate();

    expect(wording()).toBeEnabled();
    expect(draftButton()).not.toBeInTheDocument();
  });

  it("leaves out a user who only views templates", async () => {
    asUser(VIEWER);
    await openTemplate();

    expect(draftButton()).not.toBeInTheDocument();
  });

  it("leaves out a version that is no longer a draft", async () => {
    asUser(ADMIN);
    await openTemplate({ status: "active" });

    expect(draftButton()).not.toBeInTheDocument();
  });
});
