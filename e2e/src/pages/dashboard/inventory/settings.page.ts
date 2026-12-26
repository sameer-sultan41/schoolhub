import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/inventory/settings` — number patterns, purchase order approval with its tiers, stock
 * requests and the default expense category. See
 * `apps/dashboard/src/features/inventory/settings/`.
 */
export class InventorySettingsPage extends BasePage {
  readonly path = "/inventory/settings";

  /** Tier `index`'s limit, counted from 1; the last tier has none. */
  tierLimit(index: number): Locator {
    return this.page.getByRole("textbox", { name: `Orders up to, tier ${index}`, exact: true });
  }

  tierRole(index: number, role: string): Locator {
    return this.page
      .getByRole("group", { name: `Tier ${index} roles`, exact: true })
      .getByRole("checkbox", { name: role, exact: true });
  }

  get addTierButton(): Locator {
    return this.page.getByRole("button", { name: "Add tier", exact: true });
  }

  get saveButton(): Locator {
    return this.page.getByRole("button", { name: "Save", exact: true });
  }
}
