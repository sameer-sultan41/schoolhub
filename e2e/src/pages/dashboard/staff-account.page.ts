import type { Locator } from "@playwright/test";
import { AccountPage } from "../account.page";

/** The staff header's own-account screens: the bell, `/notifications` and `/account`. */
export class StaffAccountPage extends AccountPage {
  readonly path = "/account";

  /** The header's bell, by the accessible name that carries the count. */
  bell(name: string): Locator {
    return this.page.getByRole("banner").getByRole("link", { name, exact: true });
  }

  /** The user menu's way to `/account`, once the menu is open. */
  get accountItem(): Locator {
    return this.page.getByRole("menuitem", { name: "Account", exact: true });
  }
}
