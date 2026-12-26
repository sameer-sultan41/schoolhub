import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/inventory/categories` — the asset category tree. See
 * `apps/dashboard/src/features/inventory/categories/`. */
export class AssetCategoriesPage extends BasePage {
  readonly path = "/inventory/categories";

  /** The nested list of the categories under `parent`. */
  childrenOf(parent: string): Locator {
    return this.page.getByRole("list", { name: `Categories under ${parent}`, exact: true });
  }
}
