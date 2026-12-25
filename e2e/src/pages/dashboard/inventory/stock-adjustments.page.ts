import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/inventory/adjustments` and the review of one. See
 * `apps/dashboard/src/features/inventory/stock-adjustments/`. */
export class StockAdjustmentsPage extends BasePage {
  readonly path = "/inventory/adjustments";

  row(text: string): Locator {
    return this.page
      .getByRole("table", { name: "Adjustments", exact: true })
      .getByRole("row")
      .filter({ hasText: text });
  }

  /** "Review" for who may decide it, "View" for anyone else. */
  open(action: "Review" | "View", item: string): Locator {
    return this.page.getByRole("button", {
      name: `${action} the adjustment to ${item}`,
      exact: true,
    });
  }

  dialog(item: string): Locator {
    return this.page.getByRole("dialog", { name: `Adjustment to ${item}`, exact: true });
  }
}
