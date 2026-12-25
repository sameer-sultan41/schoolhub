import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/inventory/suppliers` — the supplier register and its "New supplier" dialog. See
 * `apps/dashboard/src/features/inventory/suppliers/`.
 */
export class SuppliersPage extends BasePage {
  readonly path = "/inventory/suppliers";

  /** A table row holding `text`. */
  row(text: string): Locator {
    return this.page
      .getByRole("table", { name: "Suppliers", exact: true })
      .getByRole("row")
      .filter({ hasText: text });
  }

  get newSupplierButton(): Locator {
    return this.page.getByRole("button", { name: "New supplier", exact: true });
  }

  get formDialog(): Locator {
    return this.page.getByRole("dialog", { name: "New supplier", exact: true });
  }

  field(label: "Name" | "Phone"): Locator {
    return this.formDialog.getByRole("textbox", { name: label, exact: true });
  }

  /** A "What they supply" checkbox. */
  tag(name: string): Locator {
    return this.formDialog.getByRole("checkbox", { name, exact: true });
  }

  get saveButton(): Locator {
    return this.formDialog.getByRole("button", { name: "Save", exact: true });
  }
}
