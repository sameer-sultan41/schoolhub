import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import {
  ASSET_ID,
  assetRecord,
  onePage,
  OTHER_ASSET_ID,
  OTHER_CAMPUS_ID,
  ROOM_ID,
  STAFF_ID,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { lastArg, pick } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";

import { AssignAssetsDialog } from "../assign-assets-dialog";
import {
  MANAGER,
  refusal,
  ROOM,
  schoolToday,
  staffMember,
  stubAssetReads,
  submitTwice,
} from "./assets-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ inventoryServicesMock: () => unknown }>(
      "@/features/inventory/__tests__/inventory-services-mock",
    )
    .inventoryServicesMock(),
);

const assets = jest.mocked(Services.assets);
const onOpenChange = jest.fn();

function renderDialog(records = [assetRecord()], permissions = MANAGER) {
  stubAssetReads(permissions);
  renderWithProviders(
    <AssignAssetsDialog assets={records} isBulk={records.length > 1} onOpenChange={onOpenChange} />,
  );
  return userEvent.setup();
}

async function pickStaff(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Choose a staff member" }));
  await user.click(await screen.findByRole("button", { name: /Ayesha Khan/ }));
}

const submit = () => screen.getByRole("button", { name: "Assign" });

beforeEach(() => {
  jest.clearAllMocks();
});

describe("assign dialog", () => {
  it("assign dialog sends exactly one of staff or room", async () => {
    const user = renderDialog();
    assets.assignAsset.mockRejectedValueOnce(refusal("status", "Refused.")).mockResolvedValue();
    await pickStaff(user);
    await user.click(submit());
    await screen.findByText("Refused.");
    expect(assets.assignAsset).toHaveBeenLastCalledWith(ASSET_ID, {
      staff_id: STAFF_ID,
      assigned_on: schoolToday(),
      due_back_on: null,
    });

    // The staff member stays picked behind the switch, and must not be sent with the room.
    await user.click(screen.getByRole("radio", { name: "A room" }));
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Room" })).toBeInTheDocument();
    });
    await pick(user, "Room", "LAB-1 · Computer Lab");
    await user.click(submit());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(assets.assignAsset).toHaveBeenLastCalledWith(ASSET_ID, {
      room_id: ROOM_ID,
      assigned_on: schoolToday(),
      due_back_on: null,
    });
  });

  it("starts on the school's date and refuses a later one", async () => {
    const user = renderDialog();
    const assignedOn = screen.getByLabelText("Assigned on");
    await waitFor(() => {
      expect(assignedOn).toHaveValue(schoolToday());
    });
    await pickStaff(user);
    fireEvent.change(assignedOn, { target: { value: "2099-01-01" } });
    await user.click(submit());

    expect(await screen.findByText("This date is in the future.")).toBeInTheDocument();
    expect(assets.assignAsset).not.toHaveBeenCalled();
  });

  it("ties the missing holder's message to the staff group", async () => {
    const user = renderDialog();
    await waitFor(() => {
      expect(screen.getByLabelText("Assigned on")).toHaveValue(schoolToday());
    });
    await user.click(submit());

    expect(await screen.findByRole("group", { name: "Staff member" })).toHaveAccessibleDescription(
      "Choose a staff member.",
    );
  });

  it("does not offer someone who has left", async () => {
    const user = renderDialog();
    await user.click(await screen.findByRole("button", { name: "Choose a staff member" }));

    expect(await screen.findByRole("button", { name: /Ayesha Khan/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Bilal/ })).not.toBeInTheDocument();
  });

  it("says so when it lists only some of the matching staff", async () => {
    const user = renderDialog();
    jest
      .mocked(Services.staff.fetchStaffPage)
      .mockResolvedValue(
        onePage(Array.from({ length: 11 }, (_, index) => staffMember({ id: `staff-${index}` }))),
      );
    await user.click(await screen.findByRole("button", { name: "Choose a staff member" }));

    expect(await screen.findAllByRole("button", { name: /Ayesha Khan/ })).toHaveLength(10);
    expect(
      screen.getByText("There may be more matches. Type more to find them."),
    ).toBeInTheDocument();
  });

  it("asks for the rooms of the asset's own campus", async () => {
    const user = renderDialog([assetRecord({ campus_id: OTHER_CAMPUS_ID })]);
    await user.click(await screen.findByRole("radio", { name: "A room" }));
    await waitFor(() => {
      expect(lastArg(jest.mocked(Services.rooms.fetchActiveRooms))).toBe(OTHER_CAMPUS_ID);
    });
  });

  it("tells two rooms of one name apart by their codes", async () => {
    const user = renderDialog();
    jest
      .mocked(Services.rooms.fetchActiveRooms)
      .mockResolvedValue([ROOM, { ...ROOM, id: OTHER_ASSET_ID, code: "LAB-2" }]);
    await user.click(await screen.findByRole("radio", { name: "A room" }));
    await user.click(await screen.findByRole("combobox", { name: "Room" }));

    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "LAB-1 · Computer Lab",
      "LAB-2 · Computer Lab",
    ]);
  });

  it("explains why no room can take assets from two campuses", async () => {
    const user = renderDialog([
      assetRecord(),
      assetRecord({ id: OTHER_ASSET_ID, campus_id: OTHER_CAMPUS_ID }),
    ]);
    await user.click(await screen.findByRole("radio", { name: "A room" }));

    expect(await screen.findByText(/on more than one campus/)).toBeInTheDocument();
    expect(submit()).toBeDisabled();
  });

  it("explains a staff list the viewer cannot read and holds the submit", async () => {
    renderDialog(
      [assetRecord()],
      MANAGER.filter((key) => key !== "staff.staff.view"),
    );

    expect(
      await screen.findByText("You do not have access to the staff list."),
    ).toBeInTheDocument();
    expect(submit()).toBeDisabled();
  });

  it("keeps what was entered when the save is refused", async () => {
    const user = renderDialog();
    assets.assignAsset.mockRejectedValue(
      refusal("assigned_on", "AST-2026-00001 was returned on 2026-12-20."),
    );
    await pickStaff(user);
    fireEvent.change(screen.getByLabelText("Assigned on"), { target: { value: "2026-01-02" } });
    await user.click(submit());

    expect(await screen.findByText(/was returned on 2026-12-20/)).toBeInTheDocument();
    expect(screen.getByLabelText("Assigned on")).toHaveValue("2026-01-02");
    expect(
      within(screen.getByRole("group", { name: "Staff member" })).getByText("Ayesha Khan"),
    ).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("sends one request for a double submit", async () => {
    const user = renderDialog();
    let finish: () => void = () => undefined;
    assets.assignAsset.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await pickStaff(user);
    submitTwice(submit());
    await waitFor(() => {
      expect(assets.assignAsset).toHaveBeenCalled();
    });
    finish();

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(assets.assignAsset).toHaveBeenCalledTimes(1);
  });
});
