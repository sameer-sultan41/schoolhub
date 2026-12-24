import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import {
  certificateTemplate,
  certificateTemplateRow,
  OTHER_TEMPLATE_ID,
  TEMPLATE_ID,
} from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { renderWithClient, stubObjectUrls } from "@/test-utils";

import { TemplatePage } from "../editor/template-page";
import {
  activateTemplate,
  asUser,
  button,
  deactivateTemplate,
  fetchActiveVersion,
  fetchCurrentUser,
  fetchTemplate,
  IT_ADMIN,
  openTemplate,
  previewTemplate,
  refusal,
  renderScreen,
  startNewVersion,
  stubCertificates,
  VIEWER,
  wording,
} from "./certificates-test-support";

const mockPush = jest.fn();

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return { ...testUtils.createNavigationMock(), useRouter: () => ({ push: mockPush }) };
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>("./certificates-services-mock")
    .certificatesServicesMock(),
);

const TEMPLATE_URL = `/certificates/templates/${TEMPLATE_ID}`;
const HAS_DRAFT = "This template already has a draft. Edit that one.";

beforeEach(() => {
  stubCertificates(TEMPLATE_URL);
});

function action(name: string) {
  return screen.queryByRole("button", { name });
}

describe("which actions a version offers", () => {
  it("offers a new version of an active template, and no editing", async () => {
    await openTemplate({ status: "active" });

    expect(button("Create new version")).toBeEnabled();
    expect(action("Save draft")).not.toBeInTheDocument();
    expect(action("Activate")).not.toBeInTheDocument();
    expect(wording()).toBeDisabled();
    expect(
      screen.getByText("Only a draft can be edited, so a change needs a new version."),
    ).toBeInTheDocument();
  });

  it("offers a superseded version neither editing nor deactivation", async () => {
    await openTemplate({ status: "superseded" });

    expect(button("Create new version")).toBeInTheDocument();
    expect(action("Save draft")).not.toBeInTheDocument();
    expect(action("Deactivate")).not.toBeInTheDocument();
  });

  it("lets it_admin edit and activate a draft but not deactivate it", async () => {
    asUser(IT_ADMIN);
    await openTemplate();

    expect(button("Save draft")).toBeInTheDocument();
    expect(button("Activate")).toBeEnabled();
    expect(action("Deactivate")).not.toBeInTheDocument();
  });

  it("offers a viewer only the preview", async () => {
    asUser(VIEWER);
    await openTemplate({ status: "active" });

    expect(button("Preview")).toBeEnabled();
    expect(action("Create new version")).not.toBeInTheDocument();
    expect(action("Deactivate")).not.toBeInTheDocument();
  });
});

describe("preview", () => {
  function stubTab() {
    const tab = { opener: window, close: jest.fn(), location: { replace: jest.fn() } };
    const open = jest.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    return { tab, open };
  }

  it("opens the server's PDF in a new tab", async () => {
    const restoreObjectUrls = stubObjectUrls("blob:preview");
    const { tab, open } = stubTab();
    try {
      previewTemplate.mockResolvedValue(new Blob(["%PDF"]));
      const user = await openTemplate();

      await user.click(button("Preview"));

      await waitFor(() => {
        expect(tab.location.replace).toHaveBeenCalledWith("blob:preview");
      });
      expect(previewTemplate).toHaveBeenCalledWith(TEMPLATE_ID);
      expect(tab.opener).toBeNull();
    } finally {
      open.mockRestore();
      restoreObjectUrls();
    }
  });

  it("isn't offered, nor is activation or deactivation, while there are unsaved changes", async () => {
    const user = await openTemplate();

    await user.type(wording(), " ");

    expect(button("Save to preview")).toBeDisabled();
    expect(action("Preview")).not.toBeInTheDocument();
    expect(button("Activate")).toBeDisabled();
    expect(button("Deactivate")).toBeDisabled();
    expect(
      screen.getByText("Save your changes before you preview, activate or deactivate this draft."),
    ).toBeInTheDocument();
  });

  it("closes the tab and gives the server's reason when the preview fails", async () => {
    const { tab, open } = stubTab();
    try {
      previewTemplate.mockRejectedValue(refusal("body_html", "The wording is too long to print."));
      const user = await openTemplate();

      await user.click(button("Preview"));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith("The wording is too long to print.");
      });
      expect(tab.close).toHaveBeenCalled();
    } finally {
      open.mockRestore();
    }
  });

  it("says so when the browser blocks the tab, and asks for nothing", async () => {
    const open = jest.spyOn(window, "open").mockReturnValue(null);
    try {
      const user = await openTemplate();

      await user.click(button("Preview"));

      expect(toast.error).toHaveBeenCalledWith(
        "Your browser blocked the preview tab. Allow pop-ups for this site, then try again.",
      );
      expect(previewTemplate).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
    }
  });
});

describe("activation", () => {
  async function openDialog(user: Awaited<ReturnType<typeof openTemplate>>) {
    await user.click(button("Activate"));
    return within(await screen.findByRole("alertdialog"));
  }

  it("names the version it replaces, then activates", async () => {
    fetchActiveVersion.mockResolvedValue(
      certificateTemplateRow({
        id: OTHER_TEMPLATE_ID,
        name: "Old conduct letter",
        version: 1,
        status: "active",
      }),
    );
    const user = await openTemplate({ version: 2, locale: "en" });
    const activated = certificateTemplate({ version: 2, locale: "en", status: "active" });
    activateTemplate.mockResolvedValue(activated);

    const dialog = await openDialog(user);
    expect(
      await dialog.findByText(
        "It replaces Old conduct letter, version 1, for all new certificates. Certificates already issued don't change.",
      ),
    ).toBeInTheDocument();
    expect(fetchActiveVersion).toHaveBeenCalledWith({ code: "character", locale: "en" });
    fetchTemplate.mockResolvedValue(activated);
    await user.click(dialog.getByRole("button", { name: "Activate" }));

    expect(await screen.findByRole("button", { name: "Create new version" })).toBeInTheDocument();
    expect(activateTemplate).toHaveBeenCalledWith(TEMPLATE_ID);
    expect(toast.success).toHaveBeenCalledWith("Good character, version 2, is active.");
  });

  it("says nothing is replaced when no version is in use", async () => {
    const user = await openTemplate();

    const dialog = await openDialog(user);

    expect(await dialog.findByText(/so nothing is replaced/)).toBeInTheDocument();
  });

  it("can be cancelled but not confirmed before the version in use is known", async () => {
    fetchActiveVersion.mockReturnValue(new Promise(() => undefined));
    const user = await openTemplate();

    const dialog = await openDialog(user);

    expect(dialog.getByText("Checking which version is in use…")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: /Activate/ })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(activateTemplate).not.toHaveBeenCalled();
  });

  it("still allows activation, saying what is unknown, when the check fails", async () => {
    fetchActiveVersion.mockRejectedValue(new Error("offline"));
    const user = await openTemplate();

    const dialog = await openDialog(user);

    expect(await dialog.findByText(/The version in use couldn't be checked/)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Activate" })).toBeEnabled();
  });

  it("shows the server's refusal in the dialog", async () => {
    activateTemplate.mockRejectedValue(refusal("status", "Only a draft can be activated."));
    const user = await openTemplate();

    const dialog = await openDialog(user);
    await dialog.findByText(/so nothing is replaced/);
    await user.click(dialog.getByRole("button", { name: "Activate" }));

    expect(await dialog.findByText("Only a draft can be activated.")).toBeInTheDocument();
  });
});

describe("a new version", () => {
  it("opens the new draft", async () => {
    startNewVersion.mockResolvedValue(certificateTemplate({ id: OTHER_TEMPLATE_ID, version: 2 }));
    const user = await openTemplate({ status: "active" });

    await user.click(button("Create new version"));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/certificates/templates/${OTHER_TEMPLATE_ID}`);
    });
    expect(startNewVersion).toHaveBeenCalledWith(TEMPLATE_ID);
    expect(toast.success).toHaveBeenCalledWith("Version 2 is ready to edit.");
  });

  it("gives the server's reason when the template already has a draft", async () => {
    startNewVersion.mockRejectedValue(refusal("status", HAS_DRAFT));
    const user = await openTemplate({ status: "active" });

    await user.click(button("Create new version"));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(HAS_DRAFT);
    });
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe("deactivation", () => {
  it("takes a version in use out of use", async () => {
    deactivateTemplate.mockResolvedValue(undefined);
    const user = await openTemplate({ status: "active" });

    await user.click(button("Deactivate"));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/No new certificates can be made from it/)).toBeInTheDocument();
    fetchTemplate.mockResolvedValue(certificateTemplate({ status: "deactivated" }));
    await user.click(dialog.getByRole("button", { name: "Deactivate" }));

    expect(await screen.findByText("Deactivated")).toBeInTheDocument();
    expect(deactivateTemplate).toHaveBeenCalledWith(TEMPLATE_ID);
    expect(action("Deactivate")).not.toBeInTheDocument();
  });

  it("says a draft can no longer be used, and keeps the server's refusal in the dialog", async () => {
    deactivateTemplate.mockRejectedValue(refusal("status", "This version is already out of use."));
    const user = await openTemplate();

    await user.click(button("Deactivate"));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(
      dialog.getByText("This draft can no longer be edited or activated."),
    ).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Deactivate" }));

    expect(await dialog.findByText("This version is already out of use.")).toBeInTheDocument();
  });
});

describe("a page that can't be shown", () => {
  it("says the template wasn't found", async () => {
    fetchTemplate.mockRejectedValue(
      new ApiError({
        code: "not_found",
        message: "Not found.",
        status: 404,
        url: `/document-templates/${TEMPLATE_ID}`,
      }),
    );
    await renderScreen(<TemplatePage templateId={TEMPLATE_ID} />);

    expect(await screen.findByText("Template not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All templates" })).toHaveAttribute(
      "href",
      "/certificates/templates",
    );
  });

  it("offers another try when the template couldn't be loaded", async () => {
    fetchTemplate.mockRejectedValue(new Error("offline"));
    const user = await renderScreen(<TemplatePage templateId={TEMPLATE_ID} />);
    expect(await screen.findByText("The template couldn't be loaded.")).toBeInTheDocument();

    fetchTemplate.mockResolvedValue(certificateTemplate());
    await user.click(button("Try again"));

    expect(await screen.findByRole("textbox", { name: "Wording" })).toBeInTheDocument();
  });

  it("says the permissions couldn't be loaded", async () => {
    fetchCurrentUser.mockRejectedValue(new Error("offline"));
    renderWithClient(<TemplatePage templateId={TEMPLATE_ID} />);

    expect(
      await screen.findByText("Your permissions couldn't be loaded. Reload the page to try again."),
    ).toBeInTheDocument();
  });
});
