import type { Locator } from "@playwright/test";
import { CommunicationPage } from "./communication.page";

/**
 * `/communication/preferences` — the staff "My notifications" tab: the caller's own category x
 * channel matrix, each cell named "<category> by <channel>". See
 * `apps/dashboard/src/features/communication/preferences/preference-matrix.tsx`.
 */
export class MyNotificationsPage extends CommunicationPage {
  readonly path = "/communication/preferences";

  get heading(): Locator {
    return this.page.getByRole("heading", { level: 1 });
  }

  preference(category: string, channel: string): Locator {
    return this.page.getByRole("checkbox", { name: `${category} by ${channel}`, exact: true });
  }
}
