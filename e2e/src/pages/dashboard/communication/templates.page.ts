import type { Locator } from "@playwright/test";
import { CommunicationPage } from "./communication.page";

/**
 * `/communication/templates` — the template catalog: a section per event, a row per channel
 * named "<event description>, <channel>" with its Default / Overridden badge and actions
 * (Override or Edit, Preview, Reset to default), the editor dialog and the preview. See
 * `apps/dashboard/src/features/communication/templates/`.
 */
export class TemplatesPage extends CommunicationPage {
  readonly path = "/communication/templates";

  row(description: string, channel: string): Locator {
    return this.page.getByRole("listitem", { name: `${description}, ${channel}`, exact: true });
  }

  rowAction(description: string, channel: string, action: string): Locator {
    return this.row(description, channel).getByRole("button", { name: action, exact: true });
  }

  field(label: string): Locator {
    return this.page.getByLabel(label, { exact: true });
  }

  insertVariable(name: string): Locator {
    return this.page.getByRole("button", { name: `Insert {{ ${name} }}`, exact: true });
  }

  get save(): Locator {
    return this.page.getByRole("button", { name: "Save", exact: true });
  }

  get dialog(): Locator {
    return this.page.getByRole("dialog");
  }

  get confirmDialog(): Locator {
    return this.page.getByRole("alertdialog");
  }
}
