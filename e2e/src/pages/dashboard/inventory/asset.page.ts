import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/inventory/assets/{id}` — one asset, and the dialogs that assign, return and dispose of it. The
 * assign dialog is also the register's bulk assignment.
 */
export class AssetPage extends BasePage {
  readonly path = "/inventory/assets";

  /** A page action; a dialog's own button of the same name is `dialogButton`. */
  action(name: "Assign" | "Return" | "Mark as lost" | "Dispose" | "Print label"): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  dialog(name: string): Locator {
    return this.page.getByRole("dialog", { name, exact: true });
  }

  dialogButton(dialog: string, name: string): Locator {
    return this.dialog(dialog).getByRole("button", { name, exact: true });
  }

  /** A fact's value, such as the condition or the holder. */
  fact(value: string): Locator {
    return this.page.getByRole("definition").getByText(value, { exact: true });
  }

  /** A custody history row holding `text`. */
  custodyRow(text: string): Locator {
    return this.page
      .getByRole("table", { name: "Custody history", exact: true })
      .getByRole("row")
      .filter({ hasText: text });
  }

  async chooseStaff(dialog: string, name: string): Promise<void> {
    await this.dialogButton(dialog, "Choose a staff member").click();
    await this.page.getByRole("textbox", { name: "Search staff", exact: true }).fill(name);
    await this.page.getByRole("listitem").getByRole("button", { name }).click();
  }

  async chooseCondition(dialog: string, name: string): Promise<void> {
    await this.dialog(dialog).getByRole("combobox", { name: "Condition on return" }).click();
    await this.page.getByRole("option", { name, exact: true }).click();
  }
}
