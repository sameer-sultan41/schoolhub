import type { Locator } from "@playwright/test";
import { BasePage } from "../base.page";

/** `/students/invitations`: parents to check and invite to the portal, one tab per status. */
export class GuardianInvitationsPage extends BasePage {
  readonly path = "/students/invitations";

  row(name: string): Locator {
    return this.page.getByRole("table").getByRole("row").filter({ hasText: name });
  }

  /** A status tab with its count, such as "Ready to invite (3)". */
  tab(label: string, count: number): Locator {
    return this.page.getByRole("tab", { name: `${label} (${String(count)})`, exact: true });
  }

  get classFilter(): Locator {
    return this.page.getByRole("combobox", { name: "Class", exact: true });
  }

  /** Every checkbox: the page's own first, then one per row that can be invited. */
  get checkboxes(): Locator {
    return this.page.getByRole("table").getByRole("checkbox");
  }

  get selectPage(): Locator {
    return this.page.getByRole("checkbox", { name: "Select every parent on this page" });
  }

  inviteButton(count: number): Locator {
    return this.page.getByRole("button", { name: `Invite ${String(count)} parents`, exact: true });
  }

  /** The confirmation before the emails go. */
  get confirmation(): Locator {
    return this.page.getByRole("alertdialog");
  }

  /** The guardian's form, opened from a row. */
  get guardianForm(): Locator {
    return this.page.getByRole("dialog");
  }

  /** Corrects a parent's email from their row. */
  async setEmail(name: string, email: string): Promise<void> {
    await this.page.getByRole("button", { name: `Edit ${name}`, exact: true }).click();
    await this.guardianForm.getByLabel("Email", { exact: true }).fill(email);
    await this.guardianForm.getByRole("button", { name: "Save", exact: true }).click();
  }
}
