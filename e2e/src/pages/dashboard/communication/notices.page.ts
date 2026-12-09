import type { Locator } from "@playwright/test";
import { CommunicationPage } from "./communication.page";

/**
 * `/communication/notices` — the staff Notices directory: a row per notice (number, title,
 * type, status), "New notice" in the toolbar, a Status filter, and a row's sheet with the
 * lifecycle buttons (Edit, Submit for approval, Approve and publish, Return to draft, Download
 * PDF), each confirmed in an alert dialog. See
 * `apps/dashboard/src/features/communication/notices/`.
 */
export class NoticesPage extends CommunicationPage {
  readonly path = "/communication/notices";

  get newNotice(): Locator {
    return this.page.getByRole("button", { name: "New notice", exact: true });
  }

  row(title: string): Locator {
    return this.page.getByRole("row").filter({ hasText: title });
  }

  get statusFilter(): Locator {
    return this.page.getByRole("combobox", { name: "Status", exact: true });
  }

  field(label: string): Locator {
    return this.page.getByLabel(label, { exact: true });
  }

  audience(name: string): Locator {
    return this.page.getByRole("radio", { name, exact: true });
  }

  get save(): Locator {
    return this.page.getByRole("button", { name: "Save", exact: true });
  }

  /** The open notice's sheet. */
  get sheet(): Locator {
    return this.page.getByRole("dialog");
  }

  sheetAction(name: string): Locator {
    return this.sheet.getByRole("button", { name, exact: true });
  }

  get confirmDialog(): Locator {
    return this.page.getByRole("alertdialog");
  }

  confirm(name: string): Locator {
    return this.confirmDialog.getByRole("button", { name, exact: true });
  }
}
