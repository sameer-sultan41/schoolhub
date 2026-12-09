import type { Locator } from "@playwright/test";
import { CommunicationPage } from "./communication.page";

/**
 * `/communication/delivery-logs` — the read-only delivery log: a row per attempt (masked
 * recipient, status badge), filters, counts by status and a detail sheet with the message. See
 * `apps/dashboard/src/features/communication/delivery/`.
 */
export class DeliveryLogsPage extends CommunicationPage {
  readonly path = "/communication/delivery-logs";

  row(text: string): Locator {
    return this.page.getByRole("row").filter({ hasText: text });
  }

  get sheet(): Locator {
    return this.page.getByRole("dialog");
  }
}
