import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/inventory/stock` — the stock items and the "New stock item" dialog. See
 * `apps/dashboard/src/features/inventory/stock/`.
 */
export class StockPage extends BasePage {
  readonly path = "/inventory/stock";

  /** A table row holding `text`. */
  row(text: string): Locator {
    return this.page
      .getByRole("table", { name: "Stock items", exact: true })
      .getByRole("row")
      .filter({ hasText: text });
  }

  itemLink(name: string): Locator {
    return this.page.getByRole("link", { name, exact: true });
  }

  get lowStockFilter(): Locator {
    return this.page.getByRole("checkbox", { name: "Low stock", exact: true });
  }

  get newItemButton(): Locator {
    return this.page.getByRole("button", { name: "New stock item", exact: true });
  }

  get formDialog(): Locator {
    return this.page.getByRole("dialog", { name: "New stock item", exact: true });
  }

  field(
    label: "Name" | "SKU" | "Unit" | "Reorder level" | "Opening quantity" | "Opening unit cost",
  ): Locator {
    return this.formDialog.getByRole("textbox", { name: label, exact: true });
  }

  async chooseCampus(name: string): Promise<void> {
    await this.formDialog.getByRole("combobox", { name: "Campus", exact: true }).click();
    await this.page.getByRole("option", { name, exact: true }).click();
  }

  get saveButton(): Locator {
    return this.formDialog.getByRole("button", { name: "Save", exact: true });
  }
}
