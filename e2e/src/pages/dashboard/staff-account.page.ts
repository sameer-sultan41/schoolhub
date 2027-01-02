import type { Locator } from "@playwright/test";
import { AccountPage } from "../account.page";

/** The staff header's own-account screens: the bell, `/notifications` and `/account`. */
export class StaffAccountPage extends AccountPage {
  readonly path = "/account";

  /** The header's bell, by the accessible name that carries the count. */
  bell(name: string): Locator {
    return this.page.getByRole("banner").getByRole("link", { name, exact: true });
  }

  /** The platform's logo in the header, shown only below the desktop width. */
  get headerLogo(): Locator {
    return this.page.getByRole("banner").getByRole("link", { name: "SchoolHub", exact: true });
  }

  /** Every button in the header: a panel added back there adds one. */
  get headerButtons(): Locator {
    return this.page.getByRole("banner").getByRole("button");
  }

  // ---- two-step sign-in -------------------------------------------------------------------

  get turnOnTwoStep(): Locator {
    return this.page.getByRole("button", { name: "Turn on — Two-step sign-in", exact: true });
  }

  get turnOffTwoStep(): Locator {
    return this.page.getByRole("button", { name: "Turn off — Two-step sign-in", exact: true });
  }

  /** The password that starting, and turning off, ask for again. */
  get twoStepPassword(): Locator {
    return this.page.getByRole("textbox", { name: "Your password", exact: true });
  }

  get twoStepCode(): Locator {
    return this.page.getByRole("textbox", { name: "Authentication code", exact: true });
  }

  get startTwoStep(): Locator {
    return this.page.getByRole("button", { name: "Set up authenticator", exact: true });
  }

  get confirmTwoStep(): Locator {
    return this.page.getByRole("button", { name: "Turn on two-step sign-in", exact: true });
  }

  /** The base32 key the scan step shows for typing into an app. */
  get twoStepKey(): Locator {
    return this.page.getByText(/^[A-Z2-7]{16,}$/);
  }

  /** The recovery codes, on screen only until "Continue". */
  get recoveryCodes(): Locator {
    return this.page.getByRole("listitem").filter({ hasText: /^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/ });
  }

  get codesSaved(): Locator {
    return this.page.getByRole("checkbox", {
      name: "I have saved these codes somewhere safe.",
      exact: true,
    });
  }

  get finishTwoStep(): Locator {
    return this.page.getByRole("button", { name: "Continue", exact: true });
  }

  /** The dialog that turns it off. */
  get turnOffDialog(): Locator {
    return this.page.getByRole("dialog", { name: "Turn off two-step sign-in", exact: true });
  }

  get turnOffSubmit(): Locator {
    return this.turnOffDialog.getByRole("button", { name: "Turn off", exact: true });
  }

  get useRecoveryCode(): Locator {
    return this.turnOffDialog.getByRole("button", { name: "Use a recovery code instead" });
  }

  get recoveryCode(): Locator {
    return this.turnOffDialog.getByRole("textbox", { name: "Recovery code", exact: true });
  }

  /** The user menu's way to `/account`, once the menu is open. */
  get accountItem(): Locator {
    return this.page.getByRole("menuitem", { name: "Account", exact: true });
  }
}
