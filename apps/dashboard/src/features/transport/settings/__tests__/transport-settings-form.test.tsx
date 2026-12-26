import { screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";

import { Services } from "@/services";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { FEE_HEAD_ID, transportSettings } from "@/test-fixtures/transport";
import { refetchAll } from "@/test-utils";

import {
  forbidden,
  MODULE_OFF,
  moduleDisabled,
  NO_PERMISSION,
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
const updateSettings = mocked(Services.transportSettings.updateTransportSettings);

const renderSettings = () => renderTransport(<TransportSettingsForm />);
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
});
