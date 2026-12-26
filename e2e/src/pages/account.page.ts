import type { Locator } from "@playwright/test";
import { BasePage } from "./base.page";

/** The inbox and the change-password form, which the staff shell and the portal both render
 * (`apps/dashboard/src/features/{notifications,account}/`). */
export abstract class AccountPage extends BasePage {
  // ---- inbox ------------------------------------------------------------------------------

  /** A notification's row (the button that opens it), found by its title. */
  notification(title: string): Locator {
    return this.page.getByRole("button").filter({ hasText: title });
  }

  /** The "Unread" badge inside a notification's row. */
  unreadFlag(row: Locator): Locator {
    return row.getByText("Unread", { exact: true });
  }

  get markAllRead(): Locator {
    return this.page.getByRole("button", { name: "Mark all read", exact: true });
  }

  // ---- change password --------------------------------------------------------------------

  get currentPassword(): Locator {
    return this.page.getByLabel("Current password", { exact: true });
  }

  get newPassword(): Locator {
    return this.page.getByLabel("New password", { exact: true });
  }

  get confirmPassword(): Locator {
    return this.page.getByLabel("Confirm new password", { exact: true });
  }

  get changePassword(): Locator {
    return this.page.getByRole("button", { name: "Change password", exact: true });
  }
}
