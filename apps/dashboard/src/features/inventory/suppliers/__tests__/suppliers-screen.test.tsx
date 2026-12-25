import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { Services, type SupplierRecord } from "@/services";
import {
  DUPLICATE_SUPPLIER_MESSAGE,
  SUPPLIER_ID,
  supplierPage,
  supplierRecord,
} from "@/services/modules/inventory/suppliers/__tests__/suppliers-fixtures";
import { lastArg, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, refetchAll, renderWithClient, renderWithProviders, setUrl } from "@/test-utils";

import { SuppliersTable } from "../suppliers-table";
import { SuppliersToolbar } from "../suppliers-toolbar";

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

const suppliers = jest.mocked(Services.suppliers);
const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);

const KEEPER: PermissionKey[] = [
  "inventory.supplier.view",
  "inventory.supplier.create",
  "inventory.supplier.update",
];

function renderScreen() {
  renderWithProviders(
    <>
      <SuppliersToolbar />
      <SuppliersTable />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

function apiError(status: 403 | 422, code: string, field?: string, message = "Refused.") {
  return new ApiError({
    code,
    message,
    status,
    url: "/suppliers",
    details: field ? [{ field, issue: message }] : [],
  });
}

beforeEach(() => {
  setUrl("/inventory/suppliers");
  jest.clearAllMocks();
  mockFetchCurrentUser.mockResolvedValue(buildUser(KEEPER));
  suppliers.fetchSupplierPage.mockResolvedValue(supplierPage([supplierRecord()]));
  suppliers.createSupplier.mockResolvedValue(supplierRecord());
  suppliers.updateSupplier.mockResolvedValue(supplierRecord());
  suppliers.setSupplierStatus.mockResolvedValue(supplierRecord());
});

describe("suppliers list", () => {
  it("asks the API for the view the URL holds", async () => {
    setUrl("/inventory/suppliers?status=inactive&tag=books&sort=-status&page=2&search=paper");
    suppliers.fetchSupplierPage.mockResolvedValue({
      items: [supplierRecord()],
      pagination: { page: 2, page_size: 10, total_count: 11, total_pages: 2 },
    });

    renderScreen();

    expect(await screen.findByText("Paper World")).toBeInTheDocument();
    expect(lastArg(suppliers.fetchSupplierPage)).toEqual(
      expect.objectContaining({
        status: "inactive",
        tag: "books",
        search: "paper",
        ordering: "-status",
        page: 2,
      }),
    );
  });

  it("keeps a picked filter in the URL and sends it", async () => {
    const user = renderScreen();
    await screen.findByText("Paper World");

    await pick(user, "Supplies", "Vehicle workshop");

    expect(urlParam("tag")).toBe("vehicle_workshop");
    await waitFor(() => {
      expect(lastArg(suppliers.fetchSupplierPage)).toEqual(
        expect.objectContaining({ tag: "vehicle_workshop" }),
      );
    });
  });

  it("tells an empty register from a search with no match", async () => {
    suppliers.fetchSupplierPage.mockResolvedValue(supplierPage([]));
    const user = renderScreen();

    expect(await screen.findByText("No suppliers yet")).toBeInTheDocument();
    await pick(user, "Status", "Inactive");

    expect(await screen.findByText("No matching suppliers")).toBeInTheDocument();
    expect(screen.queryByText("No suppliers yet")).not.toBeInTheDocument();
  });

  it("offers a retry when the list fails to load", async () => {
    suppliers.fetchSupplierPage.mockRejectedValueOnce(new Error("offline"));
    const user = renderScreen();

    expect(await screen.findByText("The suppliers could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Paper World")).toBeInTheDocument();
  });

  it.each([
    ["permission_denied", "You do not have permission to do that."],
    ["module_disabled", "This feature is not enabled for your school."],
  ])("says why when the API refuses with %s", async (code, message) => {
    suppliers.fetchSupplierPage.mockRejectedValue(apiError(403, code));

    renderScreen();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("gives a librarian the list without create, edit or status controls", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser(["inventory.supplier.view"]));

    renderScreen();

    expect(await screen.findByText("Paper World")).toBeInTheDocument();
    expect(await screen.findByText(USER_LOADED)).toBeInTheDocument();
    for (const name of ["New supplier", "Edit Paper World", "Deactivate Paper World"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("gives a store keeper all three controls", async () => {
    renderScreen();
    // "New supplier" is there but disabled until the viewer is known.
    await screen.findByText(USER_LOADED);

    for (const name of ["New supplier", "Edit Paper World", "Deactivate Paper World"]) {
      expect(await screen.findByRole("button", { name })).toBeEnabled();
    }
  });
});

describe("supplier status", () => {
  it("deactivates only after the confirmation", async () => {
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Deactivate Paper World" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Deactivate Paper World?" });
    expect(suppliers.setSupplierStatus).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Deactivate" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(suppliers.setSupplierStatus.mock.calls).toEqual([[SUPPLIER_ID, "inactive"]]);
  });

  it("offers an inactive supplier its reactivation", async () => {
    suppliers.fetchSupplierPage.mockResolvedValue(
      supplierPage([supplierRecord({ status: "inactive" })]),
    );
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Reactivate Paper World" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Reactivate" }));

    await waitFor(() => {
      expect(suppliers.setSupplierStatus.mock.calls).toEqual([[SUPPLIER_ID, "active"]]);
    });
  });

  it("keeps the confirmation open with the reason when the API refuses", async () => {
    suppliers.setSupplierStatus.mockRejectedValue(apiError(403, "permission_denied"));
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Deactivate Paper World" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate" }));

    expect(
      await within(dialog).findByText("You do not have permission to do that."),
    ).toBeInTheDocument();
  });

  it("reads the list again after a refusal", async () => {
    suppliers.setSupplierStatus.mockRejectedValue(apiError(403, "permission_denied"));
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: "Deactivate Paper World" }));
    const dialog = await screen.findByRole("alertdialog");
    suppliers.fetchSupplierPage.mockResolvedValue(
      supplierPage([supplierRecord({ name: "Paper City" })]),
    );
    await user.click(within(dialog).getByRole("button", { name: "Deactivate" }));

    expect(await screen.findByText("Paper City")).toBeInTheDocument();
    expect(dialog).toBeInTheDocument();
  });
});

describe("supplier form", () => {
  async function openNew() {
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: "New supplier" }));
    return { user, dialog: within(await screen.findByRole("dialog", { name: "New supplier" })) };
  }

  it("creates a supplier with its tags", async () => {
    const { user, dialog } = await openNew();

    await user.type(dialog.getByRole("textbox", { name: "Name" }), "City Books");
    await user.click(dialog.getByRole("checkbox", { name: "Books" }));
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(suppliers.createSupplier.mock.calls).toEqual([
      [
        {
          name: "City Books",
          contact_person: "",
          phone: "",
          email: "",
          address: "",
          tax_no: "",
          categories: ["books"],
        },
      ],
    ]);
    expect(toast.success).toHaveBeenCalledWith("Supplier saved.");
  });

  it("maps a server duplicate-name error to the field and keeps the input", async () => {
    suppliers.createSupplier.mockRejectedValue(
      apiError(422, "domain_rule_violation", "name", DUPLICATE_SUPPLIER_MESSAGE),
    );
    const { user, dialog } = await openNew();
    const name = dialog.getByRole("textbox", { name: "Name" });

    await user.type(name, "Paper World");
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(name).toHaveAccessibleDescription(DUPLICATE_SUPPLIER_MESSAGE);
    });
    expect(dialog.getAllByText(DUPLICATE_SUPPLIER_MESSAGE)).toHaveLength(1);
    expect(name).toHaveValue("Paper World");
  });

  it("shows a refusal that names no field as the form's message and keeps the input", async () => {
    suppliers.createSupplier.mockRejectedValue(apiError(403, "permission_denied"));
    const { user, dialog } = await openNew();

    await user.type(dialog.getByRole("textbox", { name: "Name" }), "City Books");
    await user.click(dialog.getByRole("button", { name: "Save" }));

    expect(await dialog.findByText("You do not have permission to do that.")).toBeInTheDocument();
    expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("City Books");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("reads the list again after a refused save", async () => {
    suppliers.createSupplier.mockRejectedValue(
      apiError(422, "domain_rule_violation", "name", DUPLICATE_SUPPLIER_MESSAGE),
    );
    const { user, dialog } = await openNew();
    suppliers.fetchSupplierPage.mockResolvedValue(
      supplierPage([supplierRecord(), supplierRecord({ id: "supplier-2", name: "City Books" })]),
    );
    await user.type(dialog.getByRole("textbox", { name: "Name" }), "City Books");
    await user.click(dialog.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("City Books")).toBeInTheDocument();
    expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("City Books");
  });

  it("sends one request for a double submit", async () => {
    let finish: (record: SupplierRecord) => void = () => undefined;
    suppliers.createSupplier.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { user, dialog } = await openNew();

    const name = dialog.getByRole("textbox", { name: "Name" });
    await user.type(name, "City Books");
    const formElement = name.closest("form");
    if (!formElement) throw new Error("the name is not in a form");
    fireEvent.submit(formElement);
    fireEvent.submit(formElement);
    await waitFor(() => {
      expect(suppliers.createSupplier).toHaveBeenCalled();
    });
    finish(supplierRecord());

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(suppliers.createSupplier).toHaveBeenCalledTimes(1);
  });

  it("follows a refetch until it is edited, and never undoes another user's change", async () => {
    const { queryClient } = renderWithClient(<SuppliersTable />);
    const user = userEvent.setup();
    const refetchWith = async (changes: Partial<SupplierRecord>) => {
      suppliers.fetchSupplierPage.mockResolvedValue(supplierPage([supplierRecord(changes)]));
      await refetchAll(queryClient);
    };
    await user.click(await screen.findByRole("button", { name: "Edit Paper World" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Edit supplier" }));
    const phone = dialog.getByRole("textbox", { name: "Phone" });

    await refetchWith({ phone: "0300 1111111" });
    await waitFor(() => {
      expect(phone).toHaveValue("0300 1111111");
    });

    await user.clear(dialog.getByRole("textbox", { name: "Tax number" }));
    await refetchWith({ phone: "0300 2222222", categories: ["books"] });
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(suppliers.updateSupplier.mock.calls).toEqual([[SUPPLIER_ID, { tax_no: "" }]]);
    });
  });

  it("sends an edit's changed fields alone", async () => {
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: "Edit Paper World" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Edit supplier" }));
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();

    await user.clear(dialog.getByRole("textbox", { name: "Tax number" }));
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(suppliers.updateSupplier.mock.calls).toEqual([[SUPPLIER_ID, { tax_no: "" }]]);
    });
  });
});
