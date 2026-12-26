import { fireEvent, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";

import { Services } from "@/services";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { EXPENSE_CATEGORY_ID, FEE_HEAD_ID, transportSettings } from "@/test-fixtures/transport";
import { refetchAll } from "@/test-utils";

import {
  forbidden,
  MODULE_OFF,
  moduleDisabled,
  NO_PERMISSION,
  refusal,
  renderTransport,
  renderTransportWithClient,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { TransportSettingsForm } from "../transport-settings-form";

jest.mock("next/navigation", () =>
  jest
    .requireActual<{ createNavigationMock: () => unknown }>("@/test-utils")
    .createNavigationMock(),
);

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{
      transportServicesMock: () => unknown;
    }>("../../__tests__/transport-services-mock")
    .transportServicesMock(),
);

const fetchSettings = mocked(Services.transportSettings.fetchTransportSettings);
const fetchFeeHeads = mocked(Services.transportSettings.fetchTransportFeeHeads);
const fetchCategories = mocked(Services.transportSettings.fetchSettingsExpenseCategories);
const updateSettings = mocked(Services.transportSettings.updateTransportSettings);

const renderSettings = () => renderTransport(<TransportSettingsForm />);
const firstMonth = () => screen.findByLabelText("First month to bill");
const MOVED_WARNING =
  "Months already invoiced are not changed. After moving the start back, the next invoice run bills some of the earlier months; others need Bill now under Student charges. Moving it forward cancels the pending charges before it.";
const approval = () => screen.findByRole("switch", { name: "Assignments need approval" });

describe("transport settings", () => {
  beforeEach(() => {
    stubTransport(
      "/transport/settings",
      "transport.settings.view",
      "transport.settings.update",
      "school.settings.update",
    );
    fetchSettings.mockResolvedValue(transportSettings());
    fetchFeeHeads.mockResolvedValue([{ id: FEE_HEAD_ID, code: "TRN", name: "Transport fee" }]);
    fetchCategories.mockResolvedValue({
      financeEnabled: true,
      categories: [{ id: EXPENSE_CATEGORY_ID, code: "VEH", name: "Vehicle upkeep" }],
    });
  });

  it("shows it is loading", async () => {
    fetchSettings.mockReturnValue(new Promise(() => undefined));
    await renderSettings();

    expect(screen.getByRole("status")).toHaveTextContent("Loading the transport settings");
  });

  it.each([
    ["an outage", new Error("down"), "The transport settings couldn't be loaded."],
    ["a missing permission", forbidden(), NO_PERMISSION],
    ["a switched-off module", moduleDisabled(), MODULE_OFF],
  ])("explains %s", async (_case, error, message) => {
    fetchSettings.mockRejectedValue(error);
    await renderSettings();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("sends only what changed, then waits for another change", async () => {
    updateSettings.mockResolvedValue(transportSettings({ fee_head_id: FEE_HEAD_ID }));
    const user = await renderSettings();
    const save = await screen.findByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Fee head" })).toBeEnabled();
    });

    await pick(user, "Fee head", "Transport fee");
    await user.click(save);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Transport settings saved.");
    });
    expect(updateSettings).toHaveBeenCalledWith({ fee_head_id: FEE_HEAD_ID });
    expect(save).toBeDisabled();
  });

  it.each([
    ["an untouched form", ["transport.settings.update", "school.settings.update"] as const],
    ["the read-only view", [] as const],
  ])("shows another manager's save in %s", async (_case, keys) => {
    stubTransport("/transport/settings", "transport.settings.view", ...keys);
    fetchSettings.mockResolvedValue(transportSettings());
    fetchFeeHeads.mockResolvedValue([{ id: FEE_HEAD_ID, code: "TRN", name: "Transport fee" }]);
    const { queryClient } = await renderTransportWithClient(<TransportSettingsForm />);
    expect(await approval()).not.toBeChecked();

    fetchSettings.mockResolvedValue(
      transportSettings({
        part_month: "full_month",
        require_approval: true,
        fee_head_id: FEE_HEAD_ID,
      }),
    );
    await refetchAll(queryClient);

    await waitFor(() => {
      expect(screen.getByRole("switch")).toBeChecked();
    });
    expect(screen.getByRole("combobox", { name: "Charge for a part month" })).toHaveTextContent(
      "The full month",
    );
    expect(screen.getByRole("combobox", { name: "Fee head" })).toHaveTextContent("Transport fee");
    // The read-only view has no Save.
    for (const save of screen.queryAllByRole("button", { name: "Save" })) {
      expect(save).toBeDisabled();
    }
  });

  it("keeps an edit through a refetch, and doesn't undo what that brought", async () => {
    updateSettings.mockResolvedValue(
      transportSettings({ part_month: "full_month", require_approval: true }),
    );
    const { user, queryClient } = await renderTransportWithClient(<TransportSettingsForm />);
    await user.click(await approval());

    fetchSettings.mockResolvedValue(transportSettings({ part_month: "full_month" }));
    await refetchAll(queryClient);

    const partMonth = screen.getByRole("combobox", { name: "Charge for a part month" });
    await waitFor(() => {
      expect(partMonth).toHaveTextContent("The full month");
    });
    expect(screen.getByRole("switch")).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledWith({ require_approval: true });
    });
  });

  it("locks the approval rule without the school settings key, and still saves the rest", async () => {
    stubTransport("/transport/settings", "transport.settings.view", "transport.settings.update");
    fetchSettings.mockResolvedValue(transportSettings());
    fetchFeeHeads.mockResolvedValue([]);
    fetchCategories.mockResolvedValue({ financeEnabled: false, categories: [] });
    updateSettings.mockResolvedValue(transportSettings({ part_month: "full_month" }));
    const user = await renderSettings();

    expect(await approval()).toBeDisabled();
    expect(
      screen.getByText("Only someone who can edit the school settings can change this."),
    ).toBeInTheDocument();
    await pick(user, "Charge for a part month", "The full month");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledWith({ part_month: "full_month" });
    });
  });

  it("changes the approval rule with both keys", async () => {
    updateSettings.mockResolvedValue(transportSettings({ require_approval: true }));
    const user = await renderSettings();

    await user.click(await approval());
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledWith({ require_approval: true });
    });
  });

  it("shows the server's own sentence for a refused save", async () => {
    const sentence =
      "Changing assignment approval needs the school settings permission (school.settings.update).";
    updateSettings.mockRejectedValue(forbidden(sentence));
    const user = await renderSettings();

    await user.click(await approval());
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(sentence)).toBeInTheDocument();
  });

  it("is read-only, and says so, without the update key", async () => {
    stubTransport("/transport/settings", "transport.settings.view", "school.settings.update");
    fetchSettings.mockResolvedValue(transportSettings());
    fetchFeeHeads.mockResolvedValue([]);
    fetchCategories.mockResolvedValue({ financeEnabled: false, categories: [] });
    await renderSettings();

    expect(await approval()).toBeDisabled();
    expect(
      screen.getByText("You can view these settings but not change them."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("still names the chosen fee head once finance has switched it off", async () => {
    fetchSettings.mockResolvedValue(transportSettings({ fee_head_id: "gone" }));
    await renderSettings();

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Fee head" })).toHaveTextContent(
        "A fee head that is no longer active",
      );
    });
  });

  it("says when the fee heads fail, and keeps the rest of the form", async () => {
    fetchFeeHeads.mockRejectedValue(new Error("down"));
    await renderSettings();

    expect(await screen.findByText("The fee heads couldn't be loaded.")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Charge for a part month" })).toBeEnabled();
  });

  it("warns once the billing start moves, and sends the first of the month", async () => {
    fetchSettings.mockResolvedValue(transportSettings({ billing_starts_on: "2026-12-01" }));
    updateSettings.mockResolvedValue(transportSettings({ billing_starts_on: "2026-10-01" }));
    const user = await renderSettings();

    expect(await firstMonth()).toHaveValue("2026-12");
    expect(screen.queryByText(MOVED_WARNING)).not.toBeInTheDocument();
    fireEvent.change(await firstMonth(), { target: { value: "2026-10" } });
    expect(await screen.findByText(MOVED_WARNING)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledWith({ billing_starts_on: "2026-10-01" });
    });
    await waitFor(() => {
      expect(screen.queryByText(MOVED_WARNING)).not.toBeInTheDocument();
    });
  });

  it("warns about a first billing month too: earlier months may have been invoiced", async () => {
    await renderSettings();

    fireEvent.change(await firstMonth(), { target: { value: "2026-10" } });

    expect(await screen.findByText(MOVED_WARNING)).toBeInTheDocument();
  });

  it("shows a refused billing start under its own field, and reads the settings again", async () => {
    fetchSettings.mockResolvedValue(transportSettings({ billing_starts_on: "2026-12-01" }));
    updateSettings.mockRejectedValue(
      refusal("billing_starts_on", "Choose the first month to bill."),
    );
    const user = await renderSettings();

    fireEvent.change(await firstMonth(), { target: { value: "" } });
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Choose the first month to bill.")).toBeInTheDocument();
    expect(await firstMonth()).toBeInvalid();
    expect(updateSettings).toHaveBeenCalledWith({ billing_starts_on: null });
    await waitFor(() => {
      expect(fetchSettings).toHaveBeenCalledTimes(2);
    });
  });

  it("sets the category maintenance costs are filed under", async () => {
    updateSettings.mockResolvedValue(
      transportSettings({ default_expense_category_id: EXPENSE_CATEGORY_ID }),
    );
    const user = await renderSettings();
    await waitFor(() => {
      expect(
        screen.getByRole("combobox", { name: "Expense category for maintenance" }),
      ).toBeEnabled();
    });

    await pick(user, "Expense category for maintenance", "Vehicle upkeep");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateSettings).toHaveBeenCalledWith({
        default_expense_category_id: EXPENSE_CATEGORY_ID,
      });
    });
    // The other reads that depend on the settings are read again too.
    await waitFor(() => {
      expect(fetchCategories).toHaveBeenCalledTimes(2);
    });
  });

  it.each([
    [false, "There is nothing to choose: finance is off."],
    [true, "There is nothing to choose: add an active expense category in finance first."],
  ])(
    "holds a saved category with none offered (finance on: %s) and says why",
    async (financeEnabled, reason) => {
      fetchSettings.mockResolvedValue(
        transportSettings({ default_expense_category_id: EXPENSE_CATEGORY_ID }),
      );
      fetchCategories.mockResolvedValue({ financeEnabled, categories: [] });
      await renderSettings();

      expect(await screen.findByText(reason)).toBeInTheDocument();
      expect(
        screen.getByRole("combobox", { name: "Expense category for maintenance" }),
      ).toHaveTextContent("A category that isn't available now");
    },
  );

  it("says when the expense categories fail, and keeps the rest of the form", async () => {
    fetchCategories.mockRejectedValue(new Error("down"));
    await renderSettings();

    expect(
      await screen.findByText("The expense categories couldn't be loaded."),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Charge for a part month" })).toBeEnabled();
  });
});
