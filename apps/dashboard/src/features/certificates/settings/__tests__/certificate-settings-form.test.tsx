import { act, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import type { PermissionKey } from "@schoolhub/types";

import type { CertificateSettings } from "@/services";
import {
  asUser,
  button,
  fetchApproverRoles,
  fetchCertificateSettings,
  openScreen,
  refusal,
  renderScreen,
  stubCertificates,
  updateCertificateSettings,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import {
  certificateSettings,
  ROLE_ID,
} from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { pick } from "@/test-fixtures/list-screen";

import { CertificateSettingsForm } from "../certificate-settings-form";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{
      certificatesServicesMock: () => unknown;
    }>("@/features/certificates/templates/__tests__/certificates-services-mock")
    .certificatesServicesMock(),
);

const VIEW: PermissionKey[] = ["school.settings.view"];
const EDIT: PermissionKey[] = [...VIEW, "school.settings.update"];
const CHAIN_MOVED = /The approval chain was changed somewhere else/;
const READ_ONLY = "You can see these settings but not change them.";

const duesSwitch = () =>
  screen.getByRole("switch", { name: "Transfer certificates need clear dues" });

async function openSettings() {
  const user = await renderScreen(<CertificateSettingsForm />);
  await screen.findByRole("switch");
  return user;
}

beforeEach(() => {
  stubCertificates("/certificates/settings");
  asUser(EDIT);
  fetchCertificateSettings.mockResolvedValue(certificateSettings());
});

describe("CertificateSettingsForm", () => {
  it("shows the saved chain and dues rule", async () => {
    fetchCertificateSettings.mockResolvedValue(
      certificateSettings({
        default_approval_chain: [{ kind: "role", role_id: ROLE_ID }, { kind: "any" }],
        tc_requires_clear_dues: false,
      }),
    );
    await openSettings();

    expect(await screen.findByRole("combobox", { name: "Step 1 role" })).toHaveTextContent(
      "Principal",
    );
    expect(screen.getByRole("combobox", { name: "Step 2 approver" })).toHaveTextContent(
      "Any approver",
    );
    expect(duesSwitch()).not.toBeChecked();
    expect(button("Save")).toBeDisabled();
  });

  it("saves a new chain and leaves the dues rule out of the request", async () => {
    updateCertificateSettings.mockResolvedValue(
      certificateSettings({ default_approval_chain: [{ kind: "role", role_id: ROLE_ID }] }),
    );
    const user = await openSettings();

    await pick(user, "Step 1 approver", "A role");
    await pick(user, "Step 1 role", "Principal");
    await user.click(button("Save"));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Certificate settings saved.");
    });
    expect(updateCertificateSettings).toHaveBeenCalledWith({
      default_approval_chain: [{ kind: "role", role_id: ROLE_ID }],
    });
    expect(button("Save")).toBeDisabled();
  });

  it("saves the dues rule and leaves the chain out of the request", async () => {
    updateCertificateSettings.mockResolvedValue(
      certificateSettings({ tc_requires_clear_dues: false }),
    );
    const user = await openSettings();

    await user.click(duesSwitch());
    await user.click(button("Save"));

    await waitFor(() => {
      expect(updateCertificateSettings).toHaveBeenCalledWith({ tc_requires_clear_dues: false });
    });
    await waitFor(() => {
      expect(button("Save")).toBeDisabled();
    });
    expect(duesSwitch()).not.toBeChecked();
  });

  it.each(["before", "after"])(
    "sends only the dues rule when a colleague's chain arrives %s it is changed",
    async (order) => {
      updateCertificateSettings.mockResolvedValue(
        certificateSettings({ tc_requires_clear_dues: false }),
      );
      const { user, refetchAll } = await openScreen(<CertificateSettingsForm />);
      await screen.findByRole("switch");
      if (order === "after") await user.click(duesSwitch());

      fetchCertificateSettings.mockResolvedValue(
        certificateSettings({ default_approval_chain: [{ kind: "role", role_id: ROLE_ID }] }),
      );
      await refetchAll();
      expect(await screen.findByRole("combobox", { name: "Step 1 role" })).toHaveTextContent(
        "Principal",
      );

      if (order === "before") await user.click(duesSwitch());
      expect(duesSwitch()).not.toBeChecked();
      await user.click(button("Save"));

      await waitFor(() => {
        expect(updateCertificateSettings).toHaveBeenCalledWith({ tc_requires_clear_dues: false });
      });
    },
  );

  it("says when the chain being changed was changed elsewhere, and loads that change", async () => {
    const { user, refetchAll } = await openScreen(<CertificateSettingsForm />);
    await screen.findByRole("switch");
    await user.click(duesSwitch());
    await user.click(button("Add step"));
    expect(screen.queryByText(CHAIN_MOVED)).not.toBeInTheDocument();

    fetchCertificateSettings.mockResolvedValue(
      certificateSettings({ default_approval_chain: [{ kind: "role", role_id: ROLE_ID }] }),
    );
    await refetchAll();

    expect(await screen.findByText(CHAIN_MOVED)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Step 2 approver" })).toBeInTheDocument();

    await user.click(button("Load the change"));

    expect(await screen.findByRole("combobox", { name: "Step 1 role" })).toHaveTextContent(
      "Principal",
    );
    expect(screen.queryByRole("combobox", { name: "Step 2 approver" })).not.toBeInTheDocument();
    expect(screen.queryByText(CHAIN_MOVED)).not.toBeInTheDocument();
    // The other unsaved change stays.
    expect(duesSwitch()).not.toBeChecked();
    expect(button("Save")).toBeEnabled();
  });

  it("keeps the saved values when a read that began before the save arrives after it", async () => {
    updateCertificateSettings.mockResolvedValue(
      certificateSettings({ tc_requires_clear_dues: false }),
    );
    const { user, queryClient } = await openScreen(<CertificateSettingsForm />);
    await screen.findByRole("switch");
    let answer: (settings: CertificateSettings) => void = () => undefined;
    fetchCertificateSettings.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    fetchCertificateSettings.mockClear();
    void queryClient.invalidateQueries();
    await waitFor(() => {
      expect(fetchCertificateSettings).toHaveBeenCalled();
    });

    await user.click(duesSwitch());
    await user.click(button("Save"));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Certificate settings saved.");
    });
    await act(async () => {
      answer(certificateSettings());
      // TanStack Query hands results to React on a zero timeout.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(duesSwitch()).not.toBeChecked();
  });

  it("keeps the role names already loaded when reading them again fails", async () => {
    fetchCertificateSettings.mockResolvedValue(
      certificateSettings({ default_approval_chain: [{ kind: "role", role_id: ROLE_ID }] }),
    );
    const { refetchAll } = await openScreen(<CertificateSettingsForm />);
    const role = await screen.findByRole("combobox", { name: "Step 1 role" });
    await waitFor(() => {
      expect(role).toHaveTextContent("Principal");
    });

    fetchApproverRoles.mockRejectedValue(new Error("offline"));
    await refetchAll();

    expect(screen.getByRole("combobox", { name: "Step 1 role" })).toBeEnabled();
  });

  it("doesn't offer the subject's manager as an approver", async () => {
    const user = await openSettings();

    await user.click(screen.getByRole("combobox", { name: "Step 1 approver" }));

    expect(await screen.findByRole("option", { name: "A role" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Their manager" })).not.toBeInTheDocument();
  });

  it("won't save a role step with no role chosen", async () => {
    const user = await openSettings();

    await pick(user, "Step 1 approver", "A role");
    await user.click(button("Save"));

    expect(
      await screen.findByText("Give the chain 1 to 5 steps, with a role on every role step."),
    ).toBeInTheDocument();
    expect(updateCertificateSettings).not.toHaveBeenCalled();
  });

  it("is read-only without the update key", async () => {
    asUser(VIEW);
    await openSettings();

    expect(await screen.findByText(READ_ONLY)).toBeInTheDocument();
    expect(duesSwitch()).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Step 1 approver" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(fetchApproverRoles).not.toHaveBeenCalled();
  });

  it("shows no read-only notice to somebody who can save", async () => {
    await openSettings();

    expect(duesSwitch()).toBeEnabled();
    expect(screen.queryByText(READ_ONLY)).not.toBeInTheDocument();
  });

  it("shows a refused chain step under the chain", async () => {
    const issue = "This role can't approve certificates.";
    updateCertificateSettings.mockRejectedValue(refusal("default_approval_chain.0.role_id", issue));
    const user = await openSettings();

    await pick(user, "Step 1 approver", "A role");
    await pick(user, "Step 1 role", "Principal");
    await user.click(button("Save"));

    // The field's own message, not the alert at the top of the form.
    expect(await screen.findByText(issue)).toHaveAttribute("data-slot", "form-message");
    expect(screen.getByRole("combobox", { name: "Step 1 role" })).toHaveTextContent("Principal");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("shows a refused dues rule on its switch", async () => {
    const issue = "The fees module is needed for this rule.";
    updateCertificateSettings.mockRejectedValue(refusal("tc_requires_clear_dues", issue));
    const user = await openSettings();

    await user.click(duesSwitch());
    await user.click(button("Save"));

    await waitFor(() => {
      expect(duesSwitch()).toHaveAccessibleDescription(expect.stringContaining(issue));
    });
    expect(duesSwitch()).not.toBeChecked();
  });

  it("says when the settings can't be loaded and tries again", async () => {
    fetchCertificateSettings.mockRejectedValueOnce(new Error("network"));
    const user = await renderScreen(<CertificateSettingsForm />);

    expect(
      await screen.findByText("The certificate settings couldn't be loaded."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("switch")).toBeInTheDocument();
  });
});
