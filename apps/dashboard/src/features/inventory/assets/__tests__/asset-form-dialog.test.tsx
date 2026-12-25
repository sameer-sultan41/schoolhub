import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { lostAnswer } from "@/features/inventory/stock/__tests__/stock-support";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  ASSET_ID,
  assetRecord,
  CAMPUS_ID,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { categoryRecord } from "@/services/modules/inventory/asset-categories/__tests__/asset-categories-fixtures";
import { ASSETS_RESOURCE } from "@/services/modules/inventory/assets/assets-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { pick } from "@/test-fixtures/list-screen";
import { renderWithClient, stubObjectUrls } from "@/test-utils";

import { AssetFormDialog } from "../asset-form-dialog";
import { CAMPUSES, MANAGER, refusal, stubAssetReads, submitTwice } from "./assets-support";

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
const MAY_EXIST = /^No answer came back, so this may already have been added\./;
const UNREACHABLE = "We could not reach the server. Check your connection.";

function dialog(record?: ReturnType<typeof assetRecord>) {
  return <AssetFormDialog open onOpenChange={onOpenChange} record={record} />;
}

function renderDialog(record?: ReturnType<typeof assetRecord>, permissions = MANAGER) {
  stubAssetReads(permissions);
  return { user: userEvent.setup(), ...renderWithClient(dialog(record)) };
}

const textbox = (name: string) => screen.getByRole("textbox", { name });
const save = () => screen.getByRole("button", { name: "Save" });

beforeEach(() => {
  jest.clearAllMocks();
});

describe("a new asset", () => {
  it("leaves a blank tag to the server and says which one was given", async () => {
    assets.createAsset.mockResolvedValue(assetRecord());
    const { user } = renderDialog();
    await screen.findByRole("combobox", { name: "Campus" });
    expect(screen.getByText("Leave blank and the next tag is allocated.")).toBeInTheDocument();

    await user.type(textbox("Name"), "Dell Latitude");
    await pick(user, "Campus", "Main Campus");
    await user.type(textbox("Purchase cost"), "1200.50");
    await user.click(save());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(assets.createAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        asset_tag: "",
        name: "Dell Latitude",
        campus_id: CAMPUS_ID,
        purchase_cost: "1200.50",
        condition: "good",
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("Asset AST-2026-00001 saved.");
  });

  it("says so when it lists only some of the categories", async () => {
    stubAssetReads(MANAGER);
    jest.mocked(Services.assetCategories.fetchAssetCategories).mockResolvedValue({
      items: [categoryRecord()],
      isTruncated: true,
    });
    renderWithClient(dialog());

    expect(await screen.findByText("Only the first 1 categories are listed.")).toBeInTheDocument();
  });

  it("offers no status and no holder", async () => {
    renderDialog();
    await screen.findByRole("combobox", { name: "Campus" });

    expect(screen.queryByLabelText(/status|held by/i)).not.toBeInTheDocument();
  });

  it("shows a taken tag under the tag and keeps what was typed", async () => {
    assets.createAsset.mockRejectedValue(
      refusal("asset_tag", "An asset with this tag already exists."),
    );
    const { user } = renderDialog();
    await screen.findByRole("combobox", { name: "Campus" });
    await user.type(textbox("Name"), "Projector");
    await user.type(textbox("Asset tag"), "TAG-1");
    await pick(user, "Campus", "Main Campus");
    await user.click(save());

    await waitFor(() => {
      expect(textbox("Asset tag")).toHaveAccessibleDescription(
        /An asset with this tag already exists\./,
      );
    });
    expect(textbox("Name")).toHaveValue("Projector");
    expect(textbox("Asset tag")).toHaveValue("TAG-1");
    expect(screen.queryByText(MAY_EXIST)).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("says after a lost answer that the asset may exist, and reads the list again", async () => {
    assets.createAsset.mockRejectedValueOnce(lostAnswer());
    const { user, queryClient } = renderDialog();
    const listKey = queryKeys.list(INVENTORY_QUERY_MODULE, ASSETS_RESOURCE);
    queryClient.setQueryData(listKey, []);
    await screen.findByRole("combobox", { name: "Campus" });
    await user.type(textbox("Name"), "Projector");
    await pick(user, "Campus", "Main Campus");
    await user.click(save());

    expect(await screen.findByText(MAY_EXIST)).toBeInTheDocument();
    expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(true);
    expect(textbox("Name")).toHaveValue("Projector");
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("holds the save while no campus can be picked", async () => {
    renderDialog(
      undefined,
      MANAGER.filter((key) => key !== "school.campus.view"),
    );

    expect(await screen.findByText("You do not have access to campuses.")).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it("holds the save until a failed campus list is loaded again", async () => {
    stubAssetReads(MANAGER);
    jest.mocked(Services.dashboard.fetchCampuses).mockRejectedValue(new Error("offline"));
    renderWithClient(dialog());
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(save()).toBeDisabled();

    jest.mocked(Services.dashboard.fetchCampuses).mockResolvedValue(CAMPUSES);
    await userEvent.setup().click(retry);
    await waitFor(() => {
      expect(save()).toBeEnabled();
    });
  });

  it("sends one request for a double submit", async () => {
    let finish: (record: ReturnType<typeof assetRecord>) => void = () => undefined;
    assets.createAsset.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { user } = renderDialog();
    await screen.findByRole("combobox", { name: "Campus" });
    await user.type(textbox("Name"), "Projector");
    await pick(user, "Campus", "Main Campus");
    submitTwice(textbox("Name"));
    await waitFor(() => {
      expect(assets.createAsset).toHaveBeenCalled();
    });
    finish(assetRecord());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(assets.createAsset).toHaveBeenCalledTimes(1);
  });
});

describe("editing an asset", () => {
  it("sends only what changed", async () => {
    assets.updateAsset.mockResolvedValue(assetRecord());
    const { user } = renderDialog(assetRecord());
    expect(save()).toBeDisabled();

    await user.clear(textbox("Serial number"));
    await user.type(textbox("Serial number"), "SN-200");
    await user.click(save());

    await waitFor(() => {
      expect(assets.updateAsset).toHaveBeenCalledWith(ASSET_ID, { serial_no: "SN-200" });
    });
  });

  it("does not say after a lost answer that the edited asset may exist", async () => {
    assets.updateAsset.mockRejectedValueOnce(lostAnswer());
    const { user } = renderDialog(assetRecord());
    await user.type(textbox("Serial number"), "9");
    await user.click(save());

    expect(await screen.findByText(UNREACHABLE)).toBeInTheDocument();
    expect(screen.queryByText(MAY_EXIST)).not.toBeInTheDocument();
  });

  it("takes a refetched record into an untouched form", async () => {
    const { rerender } = renderDialog(assetRecord());
    expect(textbox("Serial number")).toHaveValue("SN-100");

    rerender(dialog(assetRecord({ serial_no: "SN-300" })));

    await waitFor(() => {
      expect(textbox("Serial number")).toHaveValue("SN-300");
    });
    expect(save()).toBeDisabled();
  });

  it("keeps a touched form through a refetch and does not undo the other edit", async () => {
    assets.updateAsset.mockResolvedValue(assetRecord());
    const { user, rerender } = renderDialog(assetRecord());
    await user.clear(textbox("Name"));
    await user.type(textbox("Name"), "Dell Latitude 7400");

    rerender(dialog(assetRecord({ serial_no: "SN-300" })));
    expect(textbox("Name")).toHaveValue("Dell Latitude 7400");
    await user.click(save());

    await waitFor(() => {
      expect(assets.updateAsset).toHaveBeenCalledWith(ASSET_ID, { name: "Dell Latitude 7400" });
    });
  });

  it.each([
    ["in_store", true],
    ["assigned", false],
    ["under_maintenance", false],
  ] as const)("while %s, the campus can change: %s", async (status, canChange) => {
    renderDialog(assetRecord({ status }));
    const campus = await screen.findByRole("combobox", { name: "Campus" });

    if (canChange) expect(campus).toBeEnabled();
    else expect(campus).toBeDisabled();
  });

  it("explains a supplier list the viewer cannot read and leaves the supplier alone", async () => {
    assets.updateAsset.mockResolvedValue(assetRecord());
    const { user } = renderDialog(
      assetRecord({ supplier_id: "3f0c1b2a-5d4e-4f60-8a71-9b2c3d4e5f60" }),
      MANAGER.filter((key) => key !== "inventory.supplier.view"),
    );
    expect(await screen.findByText("You do not have access to suppliers.")).toBeInTheDocument();
    await user.type(textbox("Serial number"), "9");
    await user.click(save());

    await waitFor(() => {
      expect(assets.updateAsset).toHaveBeenCalledWith(ASSET_ID, { serial_no: "SN-1009" });
    });
  });

  it("uploads a photo for assets, holding Save meanwhile, then sends its file", async () => {
    const restore = stubObjectUrls("blob:photo");
    let finish: (fileId: string) => void = () => undefined;
    jest.mocked(Services.files.uploadFile).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    assets.updateAsset.mockResolvedValue(assetRecord());
    const { user } = renderDialog(assetRecord());
    const photo = new File(["x"], "laptop.png", { type: "image/png" });
    await user.type(textbox("Serial number"), "9");
    await user.upload(screen.getByLabelText("Photo"), photo);

    expect(Services.files.uploadFile).toHaveBeenCalledWith(photo, "inventory.asset-photo");
    expect(save()).toBeDisabled();
    finish("file-1");
    await waitFor(() => {
      expect(save()).toBeEnabled();
    });
    await user.click(save());

    await waitFor(() => {
      expect(assets.updateAsset).toHaveBeenCalledWith(ASSET_ID, {
        serial_no: "SN-1009",
        photo_file_id: "file-1",
      });
    });
    restore();
  });

  it("removes the saved photo", async () => {
    assets.updateAsset.mockResolvedValue(assetRecord());
    assets.fetchAssetPhotoUrl.mockResolvedValue("https://files.example/laptop.png");
    const { user } = renderDialog(assetRecord({ photo_file_id: "file-1" }));
    await user.click(screen.getByRole("button", { name: "Remove photo" }));
    await user.click(save());

    await waitFor(() => {
      expect(assets.updateAsset).toHaveBeenCalledWith(ASSET_ID, { photo_file_id: null });
    });
  });
});
