import type { Locator } from "@playwright/test";
import { CommunicationPage } from "./communication.page";

/**
 * `/communication/announcements` — the Announcements directory: a row per announcement with
 * its status badge and row actions (Edit, Publish, Delete, named "<Action> <title>"), "New
 * announcement" in the toolbar, the draft form (Title, Text, the audience radios and
 * checklists) and the publish confirm. See
 * `apps/dashboard/src/features/communication/announcements/`.
 */
export class AnnouncementsPage extends CommunicationPage {
  readonly path = "/communication/announcements";

  get newAnnouncement(): Locator {
    return this.page.getByRole("button", { name: "New announcement", exact: true });
  }

  row(title: string): Locator {
    return this.page.getByRole("row").filter({ hasText: title });
  }

  rowAction(title: string, action: "Edit" | "Publish" | "Delete"): Locator {
    return this.row(title).getByRole("button", { name: `${action} ${title}`, exact: true });
  }

  field(label: string): Locator {
    return this.page.getByLabel(label, { exact: true });
  }

  audience(name: string): Locator {
    return this.page.getByRole("radio", { name, exact: true });
  }

  checkbox(name: string): Locator {
    return this.page.getByRole("checkbox", { name, exact: true });
  }

  get save(): Locator {
    return this.page.getByRole("button", { name: "Save", exact: true });
  }

  /** The publish (or delete) confirm. */
  get confirmDialog(): Locator {
    return this.page.getByRole("alertdialog");
  }

  confirm(name: string): Locator {
    return this.confirmDialog.getByRole("button", { name, exact: true });
  }
}
