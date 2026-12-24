import { fireEvent, screen, waitFor } from "@testing-library/react";

import {
  certificateTemplate,
  TEMPLATE_ID,
} from "@/services/modules/certificates/__tests__/certificates-fixtures";

import { NewTemplate } from "../editor/new-template";
import { TemplatePage } from "../editor/template-page";
import {
  button,
  fetchApproverRoles,
  fetchCurrentUser,
  fetchMergeFields,
  fetchStarters,
  fetchTemplate,
  openScreen,
  refusal,
  stubCertificates,
  updateTemplate,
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

const MINE = "<p>My wording.</p>";
const THEIRS = "<p>A colleague's wording.</p>";
const NOTICE = /This draft was changed somewhere else after you opened it/;

/** The draft after a colleague saved it. */
const colleaguesDraft = () =>
  certificateTemplate({ body_html: THEIRS, updated_at: "2026-12-03T08:00:00Z" });

async function openDraft() {
  const opened = await openScreen(<TemplatePage templateId={TEMPLATE_ID} />);
  await screen.findByRole("textbox", { name: "Wording" });
  return opened;
}

function write(text: string) {
  fireEvent.change(wording(), { target: { value: text } });
}

beforeEach(() => {
  stubCertificates(`/certificates/templates/${TEMPLATE_ID}`);
});

describe("a draft changed by somebody else", () => {
  it("is loaded into a form with nothing unsaved", async () => {
    const { refetchAll } = await openDraft();

    fetchTemplate.mockResolvedValue(colleaguesDraft());
    await refetchAll();

    await waitFor(() => {
      expect(wording()).toHaveValue(THEIRS);
    });
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(button("Save draft")).toBeDisabled();
  });

  it("leaves unsaved wording alone until the user loads the changes", async () => {
    const { user, refetchAll } = await openDraft();
    write(MINE);

    fetchTemplate.mockResolvedValue(colleaguesDraft());
    await refetchAll();

    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(wording()).toHaveValue(MINE);

    await user.click(button("Load the changes"));

    expect(wording()).toHaveValue(THEIRS);
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(button("Save draft")).toBeDisabled();
  });

  it("takes the last save's error away with the wording it was about", async () => {
    const issue = "This category always needs approval.";
    updateTemplate.mockRejectedValue(refusal("requires_approval", issue));
    const { user, refetchAll } = await openDraft();
    write(MINE);
    await user.click(button("Save draft"));
    expect(await screen.findByText(issue)).toBeInTheDocument();

    fetchTemplate.mockResolvedValue(colleaguesDraft());
    await refetchAll();
    await user.click(await screen.findByRole("button", { name: "Load the changes" }));

    expect(wording()).toHaveValue(THEIRS);
    expect(screen.queryByText(issue)).not.toBeInTheDocument();
  });

  it("isn't mistaken for the user's own save when typing goes on after it", async () => {
    const { user } = await openDraft();
    const saved = certificateTemplate({ body_html: MINE, updated_at: "2026-12-04T08:00:00Z" });
    updateTemplate.mockResolvedValue(saved);
    fetchTemplate.mockResolvedValue(saved);
    write(MINE);
    await user.click(button("Save draft"));
    await waitFor(() => {
      expect(button("Save draft")).toBeDisabled();
    });

    write("<p>More of mine.</p>");

    expect(button("Save draft")).toBeEnabled();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it("isn't mistaken for the user's own save, even when an older read arrives after it", async () => {
    const { user, refetchAll } = await openDraft();
    updateTemplate.mockResolvedValue(
      certificateTemplate({ body_html: MINE, updated_at: "2026-12-04T08:00:00Z" }),
    );
    write(MINE);
    await user.click(button("Save draft"));
    await waitFor(() => {
      expect(button("Save draft")).toBeDisabled();
    });

    // `fetchTemplate` still answers with the draft as it was before the save.
    await refetchAll();
    expect(wording()).toHaveValue(MINE);

    write("<p>More of mine.</p>");
    expect(button("Save draft")).toBeEnabled();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });
});

describe("a background read that fails", () => {
  it("keeps a new template's wording and everything already loaded", async () => {
    const { refetchAll } = await openScreen(<NewTemplate />);
    await screen.findByRole("button", { name: "Transfer certificate" });
    write(MINE);

    for (const read of [fetchCurrentUser, fetchStarters, fetchMergeFields, fetchApproverRoles]) {
      read.mockRejectedValue(new Error("offline"));
    }
    await refetchAll();

    expect(wording()).toHaveValue(MINE);
    expect(button("Transfer certificate")).toBeInTheDocument();
    expect(screen.queryByText(/record fields couldn't be loaded/)).not.toBeInTheDocument();
  });
});
