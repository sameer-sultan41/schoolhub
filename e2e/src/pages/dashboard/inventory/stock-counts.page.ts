import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/inventory/stock-counts` and one count's sheet. See
 * `apps/dashboard/src/features/inventory/stock-audits/`. */
export class StockCountsPage extends BasePage {
  readonly path = "/inventory/stock-counts";

  button(name: "Start a count" | "Save counts" | "Close count"): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  get startDialog(): Locator {
    return this.page.getByRole("dialog", { name: "Start a stock count", exact: true });
  }

  /** Starts a count of every item at `campus`, which opens its sheet. */
  async start(campus: string): Promise<void> {
    await this.button("Start a count").click();
    await this.startDialog.getByRole("combobox", { name: "Campus", exact: true }).click();
    await this.page.getByRole("option", { name: campus, exact: true }).click();
    await this.startDialog.getByRole("button", { name: "Start counting", exact: true }).click();
  }

  item(name: string): Locator {
    return this.page
      .getByRole("list", { name: "Items to count", exact: true })
      .getByRole("listitem")
      .filter({ hasText: name });
  }

  count(name: string): Locator {
    return this.item(name).getByRole("textbox");
  }

  get closeDialog(): Locator {
    return this.page.getByRole("alertdialog", { name: "Close this count?", exact: true });
  }
}
