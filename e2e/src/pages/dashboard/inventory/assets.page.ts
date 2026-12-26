import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/inventory/assets` — the asset register, its "New asset" dialog and what its ticked rows can do.
 * See `apps/dashboard/src/features/inventory/assets/`.
 */
export class AssetsPage extends BasePage {
  readonly path = "/inventory/assets";

  /** A table row holding `text`. */
  row(text: string): Locator {
    return this.page
      .getByRole("table", { name: "Assets", exact: true })
      .getByRole("row")
      .filter({ hasText: text });
  }

  /** The tag's link to the asset's page. */
  assetLink(tag: string): Locator {
    return this.page.getByRole("link", { name: tag, exact: true });
  }

  selectRow(tag: string): Locator {
    return this.page.getByRole("checkbox", { name: `Select ${tag}`, exact: true });
  }

  get newAssetButton(): Locator {
    return this.page.getByRole("button", { name: "New asset", exact: true });
  }

  get formDialog(): Locator {
    return this.page.getByRole("dialog", { name: "New asset", exact: true });
  }

  field(label: "Name" | "Asset tag" | "Serial number"): Locator {
    return this.formDialog.getByRole("textbox", { name: label, exact: true });
  }

  async chooseCampus(name: string): Promise<void> {
    await this.formDialog.getByRole("combobox", { name: "Campus", exact: true }).click();
    await this.page.getByRole("option", { name, exact: true }).click();
  }

  get saveButton(): Locator {
    return this.formDialog.getByRole("button", { name: "Save", exact: true });
  }

  /** "Assign (2)" and "Print labels (2)", shown while rows are ticked. */
  bulkButton(action: "Assign" | "Print labels", count: number): Locator {
    return this.page.getByRole("button", { name: `${action} (${String(count)})`, exact: true });
  }

  selectionCount(count: number): Locator {
    return this.page.getByText(`${String(count)} assets selected`, { exact: true });
  }
}
