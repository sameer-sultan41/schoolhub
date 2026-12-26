import type { Locator } from "@playwright/test";
import { BasePage } from "../base.page";

/**
 * A child's certificates page (`/portal/{studentId}/certificates`): the list, the request dialog
 * and a request's Cancel. Reached through the shell's tab (`PortalPage.tab`). Names come from
 * `apps/dashboard/messages/en.json` (`portal.certificates`).
 */
export class PortalCertificatesPage extends BasePage {
  readonly path = "/portal";

  get list(): Locator {
    return this.page.getByRole("list", { name: "Certificates", exact: true });
  }

  /** One certificate's row, found by its name. */
  row(name: string): Locator {
    return this.list.getByRole("listitem").filter({ hasText: name });
  }

  download(name: string): Locator {
    return this.row(name).getByRole("button", { name: new RegExp(`^Download the ${name}`) });
  }

  cancel(name: string): Locator {
    return this.row(name).getByRole("button", { name: `Cancel request for ${name}`, exact: true });
  }

  get confirmDialog(): Locator {
    return this.page.getByRole("alertdialog");
  }

  get confirmCancel(): Locator {
    return this.confirmDialog.getByRole("button", { name: "Cancel request", exact: true });
  }

  // ---- the request dialog -------------------------------------------------------------------

  get request(): Locator {
    return this.page.getByRole("button", { name: "Request certificate", exact: true });
  }

  get dialog(): Locator {
    return this.page.getByRole("dialog", { name: "Request a certificate", exact: true });
  }

  /** Picks a certificate; its listbox renders in a portal, so the option is page-level. */
  async choose(name: string): Promise<void> {
    await this.dialog.getByRole("combobox", { name: "Certificate", exact: true }).click();
    await this.page.getByRole("option", { name, exact: true }).click();
  }

  field(label: string): Locator {
    return this.dialog.getByRole("textbox", { name: label, exact: true });
  }

  get submit(): Locator {
    return this.dialog.getByRole("button", { name: "Send request", exact: true });
  }
}
