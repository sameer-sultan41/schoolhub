import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/library/settings`: loan limits, the fine policy and number patterns. */
export class LibrarySettingsPage extends BasePage {
  readonly path = "/library/settings";

  field(label: string): Locator {
    return this.page.getByLabel(label, { exact: true });
  }

  get feeHead(): Locator {
    return this.page.getByRole("combobox", { name: "Fee head for fines", exact: true });
  }

  get saveButton(): Locator {
    return this.page.getByRole("button", { name: "Save", exact: true });
  }

  async chooseFeeHead(name: string): Promise<void> {
    await this.feeHead.click();
    await this.page.getByRole("option", { name, exact: true }).click();
  }
}
