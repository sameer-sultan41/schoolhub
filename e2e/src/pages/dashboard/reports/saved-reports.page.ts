import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/reports/saved`: the viewer's saved reports and those shared with them. */
export class SavedReportsPage extends BasePage {
  readonly path = "/reports/saved";

  get search(): Locator {
    return this.page.getByRole("textbox", { name: "Search saved reports", exact: true });
  }

  row(name: string): Locator {
    return this.page.getByRole("row").filter({ hasText: name });
  }

  /** A row's icon button, such as "Copy Monthly collection". */
  action(action: "Schedule" | "Copy" | "Edit" | "Delete", name: string): Locator {
    return this.page.getByRole("button", { name: `${action} ${name}`, exact: true });
  }

  dialog(title: string): Locator {
    return this.page.getByRole("dialog", { name: title, exact: true });
  }

  confirm(title: string): Locator {
    return this.page.getByRole("alertdialog", { name: title, exact: true });
  }

  async choose(name: string, option: string): Promise<void> {
    await this.page.getByRole("combobox", { name, exact: true }).click();
    await this.page.getByRole("option", { name: option, exact: true }).click();
  }

  /** Adds a person or role to the open schedule form. */
  async addRecipient(name: string): Promise<void> {
    await this.page.getByRole("button", { name: "Add a person or role", exact: true }).click();
    await this.page
      .getByRole("textbox", { name: "Search people and roles", exact: true })
      .fill(name);
    await this.page.getByRole("listitem").getByRole("button", { name }).first().click();
  }
}
