import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/mfa/verify` and `/platform/*`: the second-factor step, the tenants list, a tenant's detail
 * page and its lifecycle dialogs. See `apps/dashboard/src/features/auth/mfa-verify-form.tsx`
 * and `apps/dashboard/src/features/platform/`. Names come from `messages/en.json`.
 */
export class PlatformConsolePage extends BasePage {
  readonly path = "/platform/tenants";

  get mfaCode(): Locator {
    return this.page.getByRole("textbox", { name: "Authentication code", exact: true });
  }

  get mfaSubmit(): Locator {
    return this.page.getByRole("button", { name: /^verify$|verifying/i });
  }

  /** A tab of the console, by its name in "Platform console sections". */
  section(name: "Tenants" | "Plans"): Locator {
    return this.page
      .getByRole("navigation", { name: "Platform console sections" })
      .getByRole("link", { name, exact: true });
  }

  get newPlan(): Locator {
    return this.page.getByRole("button", { name: "New plan" });
  }

  /** A module's checkbox in the plan form, labelled by its flag key. */
  planModule(key: string): Locator {
    return this.dialog.getByRole("checkbox", { name: key, exact: true });
  }

  /** The trial plan in the provision dialog. */
  get trialPlan(): Locator {
    return this.dialog.getByRole("combobox", { name: "Trial plan" });
  }

  option(name: string): Locator {
    return this.page.getByRole("option", { name, exact: true });
  }

  get table(): Locator {
    return this.page.getByRole("table");
  }

  row(name: string | RegExp): Locator {
    return this.table.getByRole("row").filter({ hasText: name });
  }

  get newSchool(): Locator {
    return this.page.getByRole("button", { name: "New school" });
  }

  get dialog(): Locator {
    return this.page.getByRole("dialog");
  }

  field(name: string): Locator {
    return this.dialog.getByRole("textbox", { name, exact: true });
  }

  /** The tenant detail page's lifecycle action, by its button label. */
  action(name: string): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  /** The status badge in the tenant detail page's header. */
  get status(): Locator {
    return this.page.getByRole("status", { name: "School status" });
  }
}
