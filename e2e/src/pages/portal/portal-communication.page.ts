import type { Locator } from "@playwright/test";
import { AccountPage } from "../account.page";

/**
 * The portal's communication pages: `/portal/notices` (and one notice), `/portal/notifications`
 * (the inbox) and `/portal/settings` (the preference matrix). Reached through the shell's tabs
 * (`PortalPage.tab`). See `apps/dashboard/src/features/portal/{notices,notifications,preferences}/`.
 */
export class PortalCommunicationPage extends AccountPage {
  readonly path = "/portal";

  // ---- notices ----------------------------------------------------------------------------

  notice(title: string): Locator {
    return this.page.getByRole("link", { name: title, exact: true });
  }

  /** The list's flag on a notice that still needs the guardian's acknowledgment. */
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

  // ---- settings ---------------------------------------------------------------------------

  /** One cell of the matrix, named "{category} by {channel}", e.g. "Fees by SMS". */
  preference(category: string, channel: string): Locator {
    return this.page.getByRole("checkbox", { name: `${category} by ${channel}`, exact: true });
  }
}
