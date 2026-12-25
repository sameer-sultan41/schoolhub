import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import {
  CATEGORIES,
  CHAIRS_ID,
  DUPLICATE_CATEGORY_MESSAGE,
  FURNITURE_ID,
  VEHICLES_ID,
  categoryRecord,
} from "@/services/modules/inventory/asset-categories/__tests__/asset-categories-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, refetchAll, renderWithClient, renderWithProviders, setUrl } from "@/test-utils";

import { CategoriesScreen } from "../categories-screen";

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

const categories = jest.mocked(Services.assetCategories);
const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);

const KEEPER: PermissionKey[] = [
  "inventory.asset-category.view",
  "inventory.asset-category.create",
  "inventory.asset-category.update",
];

function renderScreen() {
  renderWithProviders(
    <>
      <CategoriesScreen />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  setUrl("/inventory/categories");
  jest.clearAllMocks();
  mockFetchCurrentUser.mockResolvedValue(buildUser(KEEPER));
  categories.fetchAssetCategories.mockResolvedValue({ items: CATEGORIES, isTruncated: false });
  categories.createAssetCategory.mockResolvedValue(categoryRecord());
  categories.updateAssetCategory.mockResolvedValue(categoryRecord());
});

describe("category tree", () => {
  it("nests each category under its parent, with its rate", async () => {
    renderScreen();

    const furniture = await screen.findByRole("list", { name: "Categories under Furniture" });
    expect(within(furniture).getByText("Chairs")).toBeInTheDocument();
    const chairs = within(furniture).getByRole("list", { name: "Categories under Chairs" });
    expect(within(chairs).getByText("Stools")).toBeInTheDocument();
    expect(within(furniture).queryByText("Vehicles")).not.toBeInTheDocument();
    expect(screen.getByText("Loses 10% a year")).toBeInTheDocument();
  });

  it("says so when the list was cut short", async () => {
    categories.fetchAssetCategories.mockResolvedValue({ items: CATEGORIES, isTruncated: true });
    renderScreen();

    expect(
      await screen.findByText("This tree is incomplete: only the first 4 categories are shown."),
    ).toBeInTheDocument();
  });

  it("shows no such notice for a whole list", async () => {
    renderScreen();

    expect(await screen.findByText("Vehicles")).toBeInTheDocument();
    expect(screen.queryByText(/This tree is incomplete/)).not.toBeInTheDocument();
  });

  it("shows an empty state for a school with no categories", async () => {
    categories.fetchAssetCategories.mockResolvedValue({ items: [], isTruncated: false });
    renderScreen();

    expect(await screen.findByText("No asset categories yet")).toBeInTheDocument();
  });

  it("offers a retry when the tree fails to load", async () => {
    categories.fetchAssetCategories.mockRejectedValueOnce(new Error("offline"));
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Vehicles")).toBeInTheDocument();
  });

  it("gives an IT admin the tree without any control", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser(["inventory.asset-category.view"]));
    renderScreen();

    expect(await screen.findByText("Vehicles")).toBeInTheDocument();
    expect(await screen.findByText(USER_LOADED)).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });
});

describe("category form", () => {
  async function openEdit(name: string) {
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: `Edit ${name}` }));
    return { user, dialog: within(await screen.findByRole("dialog", { name: "Edit category" })) };
  }

  it("does not offer a category, or anything under it, as its own parent", async () => {
    const { user, dialog } = await openEdit("Chairs");

    await user.click(dialog.getByRole("combobox", { name: "Parent category" }));

    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "None (top level)",
      "Furniture",
      "Vehicles",
    ]);
  });

  it("moves a category, sending the parent alone", async () => {
    const { user, dialog } = await openEdit("Chairs");
    const parent = dialog.getByRole("combobox", { name: "Parent category" });
    expect(parent).toHaveTextContent("Furniture");

    await user.click(parent);
    await user.click(await screen.findByRole("option", { name: "Vehicles" }));
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(categories.updateAssetCategory.mock.calls).toEqual([
        [CHAIRS_ID, { parent_id: VEHICLES_ID }],
      ]);
    });
  });

  it("follows a refetch until it is edited, and never undoes another user's change", async () => {
    const { queryClient } = renderWithClient(<CategoriesScreen />);
    const user = userEvent.setup();
    const refetchWith = async (rate: string) => {
      const items = CATEGORIES.map((record) =>
        record.id === CHAIRS_ID ? { ...record, depreciation_rate: rate } : record,
      );
      categories.fetchAssetCategories.mockResolvedValue({ items, isTruncated: false });
      await refetchAll(queryClient);
    };
    await user.click(await screen.findByRole("button", { name: "Edit Chairs" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Edit category" }));
    const rate = dialog.getByRole("textbox", { name: "Depreciation rate (% a year)" });

    await refetchWith("15.00");
    await waitFor(() => {
      expect(rate).toHaveValue("15.00");
    });

    const name = dialog.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Seats");
    await refetchWith("20.00");
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(categories.updateAssetCategory.mock.calls).toEqual([[CHAIRS_ID, { name: "Seats" }]]);
    });
  });

  it("adds a category under the row it was opened from", async () => {
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: "Add a category under Furniture" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New category" }));

    await user.type(dialog.getByRole("textbox", { name: "Name" }), "Desks");
    await user.type(dialog.getByRole("textbox", { name: "Depreciation rate (% a year)" }), "12.5");
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(categories.createAssetCategory.mock.calls).toEqual([
        [{ name: "Desks", parent_id: FURNITURE_ID, depreciation_rate: "12.5" }],
      ]);
    });
  });

  it("reads the tree again after a refused move, and no longer offers that parent", async () => {
    const issue = "A category cannot sit under itself or one of its subcategories.";
    categories.updateAssetCategory.mockRejectedValue(
      new ApiError({
        code: "domain_rule_violation",
        message: issue,
        status: 422,
        url: "/asset-categories",
        details: [{ field: "parent_id", issue }],
      }),
    );
    const { user, dialog } = await openEdit("Vehicles");
    // Another user has moved Furniture, with what is under it, below Vehicles.
    const items = CATEGORIES.map((record) =>
      record.id === FURNITURE_ID ? { ...record, parent_id: VEHICLES_ID } : record,
    );
    categories.fetchAssetCategories.mockResolvedValue({ items, isTruncated: false });
    const parent = dialog.getByRole("combobox", { name: "Parent category" });
    await user.click(parent);
    await user.click(await screen.findByRole("option", { name: "Furniture" }));
    await user.click(dialog.getByRole("button", { name: "Save" }));

    expect(await dialog.findByText(issue)).toBeInTheDocument();
    // Hidden: the open dialog covers the tree.
    await screen.findByRole("list", { name: "Categories under Vehicles", hidden: true });
    await user.click(parent);
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["None (top level)"]);
  });

  it("puts a duplicate name under the field and keeps the input", async () => {
    categories.updateAssetCategory.mockRejectedValue(
      new ApiError({
        code: "domain_rule_violation",
        message: DUPLICATE_CATEGORY_MESSAGE,
        status: 422,
        url: "/asset-categories",
        details: [{ field: "name", issue: DUPLICATE_CATEGORY_MESSAGE }],
      }),
    );
    const { user, dialog } = await openEdit("Vehicles");
    const name = dialog.getByRole("textbox", { name: "Name" });

    await user.clear(name);
    await user.type(name, "Furniture");
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(name).toHaveAccessibleDescription(DUPLICATE_CATEGORY_MESSAGE);
    });
    expect(name).toHaveValue("Furniture");
  });
});
