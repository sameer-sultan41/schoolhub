import type { PermissionKey } from "@schoolhub/types";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { refusal, submitTwice } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type MyAssetRecord } from "@/services";
import { ASSET_ID, onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  inRepairRecord,
  myAssetRecord,
} from "@/services/modules/inventory/my-assets/__tests__/my-assets-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithClient, renderWithProviders } from "@/test-utils";

import { MyItems } from "../my-items";
import { MyItemsToolbar } from "../my-items-toolbar";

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

const myAssets = jest.mocked(Services.myAssets);
const TEACHER: PermissionKey[] = ["inventory.custody.view", "inventory.custody.report-fault"];
const REPORT = "Report a fault on AST-2026-00001";

/** `stub` changes the read before the first request goes out. */
function renderItems(
  items: MyAssetRecord[] = [myAssetRecord(), inRepairRecord],
  permissions = TEACHER,
  stub?: () => void,
) {
  jest.mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser(permissions));
  myAssets.fetchMyAssetPage.mockResolvedValue(onePage(items));
  stub?.();
  renderWithProviders(
    <>
      <MyItemsToolbar />
      <MyItems />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

/** Opens the report form of the first item and describes the fault. */
async function describeFault(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: REPORT }));
  const dialog = within(await screen.findByRole("dialog", { name: REPORT }));
  const description = dialog.getByRole("textbox", { name: "What is wrong?" });
  await user.type(description, "It does not turn on");
  return { dialog, description, send: () => dialog.getByRole("button", { name: /Send report/ }) };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("my items", () => {
  it("shows each item with its dates, and which one is in repair", async () => {
    renderItems();

    const [held, inRepair] = (await screen.findAllByRole("listitem")).map((item) => within(item));
    expect(screen.getByRole("heading", { name: "My items" })).toBeInTheDocument();
    expect(held?.getByText("Dell Latitude")).toBeInTheDocument();
    expect(held?.getByText("AST-2026-00001")).toBeInTheDocument();
    expect(held?.getByText("December 1st, 2026")).toBeInTheDocument();
    expect(held?.getByText("March 31st, 2027")).toBeInTheDocument();
    expect(held?.queryByText("In repair")).not.toBeInTheDocument();
    expect(inRepair?.getByText("In repair")).toBeInTheDocument();
    expect(inRepair?.getByText("No date set")).toBeInTheDocument();
  });

  it("a user with no items sees the empty state", async () => {
    renderItems([]);

    expect(await screen.findByText("You hold no items")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Items you hold" })).not.toBeInTheDocument();
  });

  it("offers a report for an item with no open repair only", async () => {
    renderItems();

    expect(await screen.findByRole("button", { name: REPORT })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Report a fault/ })).toHaveLength(1);
  });

  it("offers no report without the key", async () => {
    renderItems([myAssetRecord()], ["inventory.custody.view"]);
    await screen.findByText("Dell Latitude");
    await screen.findByText(USER_LOADED);

    expect(screen.queryByRole("button", { name: /Report a fault/ })).not.toBeInTheDocument();
  });

  it("offers a retry when the items fail to load", async () => {
    const user = renderItems([myAssetRecord()], TEACHER, () => {
      myAssets.fetchMyAssetPage.mockRejectedValueOnce(new Error("offline"));
    });

    expect(await screen.findByText("Your items could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Dell Latitude")).toBeInTheDocument();
  });

  it("keeps the items shown when a refetch fails", async () => {
    jest.mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser(TEACHER));
    myAssets.fetchMyAssetPage.mockResolvedValue(onePage([myAssetRecord()]));
    const { queryClient } = renderWithClient(<MyItems />);
    await screen.findByText("Dell Latitude");
    myAssets.fetchMyAssetPage.mockRejectedValue(new Error("offline"));
    await act(() => queryClient.invalidateQueries());

    expect(myAssets.fetchMyAssetPage).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Dell Latitude")).toBeInTheDocument();
    expect(screen.queryByText("Your items could not be loaded.")).not.toBeInTheDocument();
  });

  it("goes back a page when the last one is gone", async () => {
    const user = renderItems([], TEACHER, () => {
      myAssets.fetchMyAssetPage.mockImplementation((query) =>
        Promise.resolve({
          items: [myAssetRecord()],
          pagination: {
            page: query?.page ?? 1,
            page_size: 10,
            total_count: 11,
            // The second page answers that only one is left.
            total_pages: query?.page === 2 ? 1 : 2,
          },
        }),
      );
    });
    expect(await screen.findByText("Page 1 of 2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => {
      expect(myAssets.fetchMyAssetPage).toHaveBeenCalledWith({ page: 2, pageSize: 10 });
    });
    expect(await screen.findByText("Page 1 of 2")).toBeInTheDocument();
  });
});

describe("reporting a fault", () => {
  it("sends the description and shows the item in repair", async () => {
    myAssets.reportFault.mockResolvedValue(myAssetRecord({ repair_status: "scheduled" }));
    const user = renderItems([myAssetRecord()]);
    const { send } = await describeFault(user);
    myAssets.fetchMyAssetPage.mockResolvedValue(
      onePage([myAssetRecord({ repair_status: "scheduled" })]),
    );
    await user.click(send());

    expect(await screen.findByText("In repair")).toBeInTheDocument();
    expect(myAssets.reportFault).toHaveBeenCalledWith(ASSET_ID, "It does not turn on");
    expect(toast.success).toHaveBeenCalledWith("Fault on AST-2026-00001 reported.");
    expect(screen.queryByRole("button", { name: REPORT })).not.toBeInTheDocument();
  });

  it("report fault disables while submitting", async () => {
    let finish: (item: MyAssetRecord) => void = () => undefined;
    myAssets.reportFault.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const user = renderItems([myAssetRecord()]);
    const { description, send } = await describeFault(user);
    submitTwice(description);

    await waitFor(() => {
      expect(send()).toBeDisabled();
    });
    finish(myAssetRecord({ repair_status: "scheduled" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(myAssets.reportFault).toHaveBeenCalledTimes(1);
  });

  it("asks what is wrong before it sends anything", async () => {
    const user = renderItems([myAssetRecord()]);
    const { description, send } = await describeFault(user);
    await user.clear(description);
    await user.click(send());

    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(description).toHaveAttribute("maxlength", "1000");
    expect(myAssets.reportFault).not.toHaveBeenCalled();
  });

  it("shows why the server refuses and keeps the description", async () => {
    const issue = "A fault is already reported, or work is in progress, on this asset.";
    myAssets.reportFault.mockRejectedValue(refusal("asset_id", issue));
    const user = renderItems([myAssetRecord()]);
    const { dialog, description, send } = await describeFault(user);
    await user.click(send());

    expect(await dialog.findByText(issue)).toBeInTheDocument();
    expect(description).toHaveValue("It does not turn on");
  });

  it("no longer offers a report the server refused because a repair is already open", async () => {
    myAssets.reportFault.mockRejectedValue(refusal("asset_id", "A fault is already reported."));
    const user = renderItems([myAssetRecord()]);
    const { dialog, send } = await describeFault(user);
    myAssets.fetchMyAssetPage.mockResolvedValue(
      onePage([myAssetRecord({ repair_status: "scheduled" })]),
    );
    await user.click(send());
    await dialog.findByText("A fault is already reported.");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByText("In repair")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: REPORT })).not.toBeInTheDocument();
  });
});
