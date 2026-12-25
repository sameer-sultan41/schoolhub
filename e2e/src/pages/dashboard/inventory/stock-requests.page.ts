import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/inventory/requests` (the store's list) and `/inventory/my-requests` (the asker's own), with
 * the dialogs that make and issue a request. See
 * `apps/dashboard/src/features/inventory/stock-requests/`.
 */
export class StockRequestsPage extends BasePage {
  readonly path = "/inventory/requests";
  readonly minePath = "/inventory/my-requests";

  /** A row of whichever list is open, holding `text`. */
  row(text: string): Locator {
    return this.page.getByRole("row").filter({ hasText: text });
  }

  get newRequestButton(): Locator {
    return this.page.getByRole("button", { name: "New request", exact: true });
  }

  get formDialog(): Locator {
    return this.page.getByRole("dialog", { name: "New request", exact: true });
  }

  async chooseCampus(name: string): Promise<void> {
    await this.formDialog.getByRole("combobox", { name: "Campus", exact: true }).click();
    await this.page.getByRole("option", { name, exact: true }).click();
  }

  /** Opens the item picker; what it offers is `offeredItem`. */
  async openItems(): Promise<void> {
    await this.formDialog.getByRole("button", { name: "Add an item", exact: true }).click();
  }

  offeredItem(name: string): Locator {
    return this.page.getByRole("listitem").getByRole("button", { name });
  }

  issueButton(requester: string): Locator {
    return this.page.getByRole("button", { name: `Issue items to ${requester}`, exact: true });
  }

  issueDialog(requester: string): Locator {
    return this.page.getByRole("dialog", { name: `Issue items to ${requester}`, exact: true });
  }
}
