import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/inventory/insights` — the reorder and maintenance advice, each panel hidden while its flag is
 * off. See `apps/dashboard/src/features/inventory/insights/`.
 */
export class InventoryInsightsPage extends BasePage {
  readonly path = "/inventory/insights";

  panel(name: "Stock to reorder" | "Assets to consider replacing"): Locator {
    return this.page.getByRole("region", { name, exact: true });
  }

  /** A row of either list, by the item's or the asset's name. */
  row(text: string): Locator {
    return this.page.getByRole("row").filter({ hasText: text });
  }

  async chooseCampus(name: string): Promise<void> {
    await this.page.getByRole("combobox", { name: "Campus", exact: true }).click();
    await this.page.getByRole("option", { name, exact: true }).click();
  }
}
