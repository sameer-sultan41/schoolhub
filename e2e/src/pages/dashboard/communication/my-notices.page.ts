import type { Locator } from "@playwright/test";
import { CommunicationPage } from "./communication.page";

/**
 * `/communication/my-notices` — the published notices sent to the signed-in staff member, and
 * one of them with Acknowledge. See `apps/dashboard/src/features/received-notices/`.
 */
export class MyNoticesPage extends CommunicationPage {
  readonly path = "/communication/my-notices";

  notice(title: string): Locator {
    return this.page.getByRole("link", { name: title, exact: true });
  }

  get needsAcknowledgment(): Locator {
    return this.page.getByText("Acknowledgment needed", { exact: true });
  }

  get acknowledge(): Locator {
    return this.page.getByRole("button", { name: "Acknowledge", exact: true });
  }

  get acknowledged(): Locator {
    return this.page.getByText("Acknowledged", { exact: true });
  }

  get backToNotices(): Locator {
    return this.page.getByRole("link", { name: "Back to notices", exact: true });
  }
}
