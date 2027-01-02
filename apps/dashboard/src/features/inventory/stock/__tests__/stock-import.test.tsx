import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { StockToolbar } from "../stock-toolbar";
import { KEEPER, stubStockReads } from "./stock-support";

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

const triggerImport = jest.mocked(Services.stockItems.triggerStockItemImport);

beforeEach(() => {
  jest.clearAllMocks();
  window.sessionStorage.clear();
  setUrl("/inventory/stock");
});

describe("stock import", () => {
  it("sends the file to the stock import and lists the refused rows", async () => {
    stubStockReads([...KEEPER, "inventory.stock-item.import"]);
    triggerImport.mockResolvedValue({ jobId: "job-1" });
    jest.mocked(Services.jobs.fetchJob).mockResolvedValue({
      id: "job-1",
      job_type: "import.stock-items",
      status: "succeeded",
      progress: 100,
      result: {
        total: 2,
        succeeded: 1,
        failed: 1,
        errors: [
          {
            row: "3",
            field: "sku",
            issue: "An earlier row of this file has the same SKU on this campus.",
          },
        ],
      },
      error: null,
      created_at: "2026-12-26T09:00:00Z",
      started_at: "2026-12-26T09:00:01Z",
    });
    renderWithProviders(<StockToolbar />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Import" }));

    const dialog = within(await screen.findByRole("dialog", { name: "Import stock items" }));
    expect(
      dialog.getByText("The item's code. No two items of one campus can have the same."),
    ).toBeInTheDocument();
    const file = new File(["name,unit,campus_code"], "stock.csv", { type: "text/csv" });
    await user.upload(dialog.getByLabelText("File"), file);
    await user.click(dialog.getByRole("button", { name: "Upload" }));

    const cells = within(await screen.findByRole("table")).getAllByRole("cell");
    expect(cells.map((cell) => cell.textContent)).toEqual([
      "3",
      "sku",
      "An earlier row of this file has the same SKU on this campus.",
    ]);
    expect(screen.getByText("1 imported")).toBeInTheDocument();
    expect(triggerImport).toHaveBeenCalledWith(file);
    expect(Services.assets.triggerAssetImport).not.toHaveBeenCalled();
  });

  it("is hidden from a viewer who may add items but not import them", async () => {
    stubStockReads([...KEEPER, "inventory.asset.import"]);
    renderWithProviders(
      <>
        <StockToolbar />
        <UserLoaded />
      </>,
    );
    await screen.findByText(USER_LOADED);

    expect(await screen.findByRole("button", { name: "New stock item" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Import" })).not.toBeInTheDocument();
  });
});
