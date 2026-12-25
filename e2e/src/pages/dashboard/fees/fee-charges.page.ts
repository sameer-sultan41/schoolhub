import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/fees/charges`: what other modules charge students, with Waive and Bill now. See
 * `apps/dashboard/src/features/fees/charges/`. */
export class FeeChargesPage extends BasePage {
  readonly path = "/fees/charges";

  row(text: string): Locator {
    return this.page.getByRole("row").filter({ hasText: text });
  }

  button(name: string): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  dialog(title: string): Locator {
    return this.page.getByRole("dialog", { name: title, exact: true });
  }

  async filterByStatus(name: string): Promise<void> {
    await this.page.getByRole("combobox", { name: "Status", exact: true }).click();
    await this.page.getByRole("option", { name, exact: true }).click();
  }
}
