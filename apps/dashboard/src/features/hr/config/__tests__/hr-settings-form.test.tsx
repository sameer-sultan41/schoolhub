import { screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";

import { HrSettingsForm } from "@/features/hr/config/hr-settings/hr-settings-form";
import { LEAVE_POLICIES_QUERY_MODULE } from "@/services/modules/leave-policies/leave-policies-constant";
import {
  asUser,
  fetchSettings,
  renderScreen,
  settings,
  stubConfig,
  updateSettings,
} from "./config-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ configServicesMock: () => unknown }>("./config-services-mock")
    .configServicesMock(),
);

const LOCKED =
  "The leave year rule is fixed once leave balances exist. Contact support to change it.";

async function renderSettings() {
  const rendered = await renderScreen(<HrSettingsForm />);
  await screen.findByRole("combobox", { name: "Leave year follows" });
  return rendered;
}

const basis = () => screen.getByRole("combobox", { name: "Leave year follows" });
const startMonth = () => screen.getByRole("combobox", { name: "Starts in" });
const escalation = () => screen.getByRole("textbox", { name: /Escalate a stuck step/ });

describe("HR settings", () => {
  beforeEach(() => {
    stubConfig("/hr/settings");
    asUser(["school.settings.update", "hr.settings.update"]);
    fetchSettings.mockResolvedValue(settings());
  });

  it("leave year locked once balances exist", async () => {
    fetchSettings.mockResolvedValue(settings({ leave_year_locked: true }));
    await renderSettings();

    expect(screen.getByText(LOCKED)).toBeInTheDocument();
    expect(basis()).toBeDisabled();
    expect(startMonth()).toBeDisabled();
    // The rest of the settings still save.
    expect(escalation()).toBeEnabled();
  });

  it("leave year disabled without the school settings key", async () => {
    asUser(["hr.settings.update"]);
    await renderSettings();

    expect(basis()).toBeDisabled();
    expect(startMonth()).toBeDisabled();
    expect(
      screen.getByText("Only someone who can edit the school settings can change the leave year."),
    ).toBeInTheDocument();
    expect(screen.queryByText(LOCKED)).not.toBeInTheDocument();
    expect(escalation()).toBeEnabled();
  });

  it("lets the school settings key change the leave year while no balance exists", async () => {
    await renderSettings();

    expect(basis()).toBeEnabled();
    expect(startMonth()).toBeEnabled();
    expect(screen.queryByText(LOCKED)).not.toBeInTheDocument();
  });

  it("patches the fields it edits, leaving out the anomaly rules", async () => {
    fetchSettings.mockResolvedValue(
      settings({ anomaly_rules: { sick_leave_type_ids: ["type-9"] } }),
    );
    updateSettings.mockResolvedValue(settings({ escalation_days: 5 }));
    const { user } = await renderSettings();

    await user.clear(escalation());
    await user.type(escalation(), "5");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledWith({
        leave_year: { basis: "fiscal", start_month: 7 },
        default_leave_approval_chain: null,
        escalation_days: 5,
        coverage_min_ratio: 0.5,
      });
    });
    expect(updateSettings.mock.calls[0]?.[0]).not.toHaveProperty("anomaly_rules");
    expect(toast.success).toHaveBeenCalledWith("HR settings saved.");
  });

  it("refreshes the leave policies after a save, since they carry the default chain", async () => {
    updateSettings.mockResolvedValue(settings({ escalation_days: 5 }));
    const { user, queryClient } = await renderSettings();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");

    await user.clear(escalation());
    await user.type(escalation(), "5");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [LEAVE_POLICIES_QUERY_MODULE] });
    });
  });

  it("is read-only for a viewer with neither settings key", async () => {
    asUser(["school.settings.view"]);
    await renderSettings();

    expect(
      screen.getByText("You can view these settings but not change them."),
    ).toBeInTheDocument();
    expect(escalation()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("shows the default chain's steps once Any approver is off", async () => {
    fetchSettings.mockResolvedValue(
      settings({ default_leave_approval_chain: [{ kind: "reports_to" }, { kind: "any" }] }),
    );
    await renderSettings();

    expect(screen.getByRole("switch", { name: "Any approver" })).not.toBeChecked();
    expect(screen.getByRole("combobox", { name: "Step 1 approver" })).toHaveTextContent(
      "Their manager",
    );
    expect(screen.getByRole("button", { name: "Move step 1 down" })).toBeDisabled();
  });
});
