import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/inventory/stock/{id}` — one stock item, its ledger, and the dialogs that move its stock. */
export class StockItemPage extends BasePage {
  readonly path = "/inventory/stock";

  /** A page action; a dialog's own button of the same name is `dialogButton`. */
  action(name: "Issue" | "Return" | "Transfer"): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  dialog(name: string): Locator {
    return this.page.getByRole("dialog", { name, exact: true });
  }

  dialogButton(dialog: string, name: string): Locator {
    return this.dialog(dialog).getByRole("button", { name, exact: true });
  }

  dialogField(dialog: string, label: "Quantity" | "Reference" | "Reason"): Locator {
    return this.dialog(dialog).getByRole("textbox", { name: label, exact: true });
  }

  /** A fact's value, such as the balance. */
  fact(value: string): Locator {
    return this.page.getByRole("definition").getByText(value, { exact: true });
  }

  /** The ledger's movements, newest first, without its header row. */
  get ledgerRows(): Locator {
    return this.page
      .getByRole("table", { name: "Stock movements", exact: true })
      .getByRole("row")
      .filter({ has: this.page.getByRole("cell") });
  }

  async chooseStaff(dialog: string, name: string): Promise<void> {
    await this.dialogButton(dialog, "Choose a staff member").click();
    await this.page.getByRole("textbox", { name: "Search staff", exact: true }).fill(name);
    await this.page.getByRole("listitem").getByRole("button", { name }).click();
  }

  async chooseTarget(dialog: string, option: string): Promise<void> {
    await this.dialog(dialog).getByRole("combobox", { name: "Transfer to", exact: true }).click();
    await this.page.getByRole("option", { name: option, exact: true }).click();
  }
}
