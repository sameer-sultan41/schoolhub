import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/hr/balances` — every staff balance; a row's "Adjust" takes a change and a reason (disabled
 * on the viewer's own row) and its history lists the adjustments; "Close leave year" starts the
 * year close and shows how it ended. See `apps/dashboard/src/features/hr/config/balances/`.
 */
export class HrBalancesPage extends BasePage {
  readonly path = "/hr/balances";

  get table(): Locator {
    return this.page.getByRole("table", { name: "Staff leave balances" });
  }

  adjust(name: string): Locator {
    return this.page.getByRole("button", { name: `Adjust ${name}'s balance`, exact: true });
  }

  history(name: string): Locator {
    return this.page.getByRole("button", { name: `${name}'s adjustment history`, exact: true });
  }

  get closeYear(): Locator {
    return this.page.getByRole("button", { name: "Close leave year", exact: true });
  }

  /** The open dialog or sheet, named by its title. */
  dialog(title: string | RegExp): Locator {
    return this.page.getByRole("dialog", { name: title });
  }
}

/**
 * `/hr/leave-policies` — the policies, and Add with who it applies to and its own approval
 * chain. See `apps/dashboard/src/features/hr/config/leave-policies/`.
 */
export class HrLeavePoliciesPage extends BasePage {
  readonly path = "/hr/leave-policies";

  get add(): Locator {
    return this.page.getByRole("button", { name: "Add policy", exact: true });
  }

  dialog(title: string | RegExp): Locator {
    return this.page.getByRole("dialog", { name: title });
  }

  /** Picks `option` from the dialog's select named `label`. */
  async pick(dialog: Locator, label: string, option: string): Promise<void> {
    await dialog.getByRole("combobox", { name: label, exact: true }).click();
    await this.page.getByRole("option", { name: option, exact: true }).click();
  }
}

/**
 * `/hr/settings` — the leave year rule (fixed once balances exist, and only the school settings
 * key changes it), the default chain, escalation and coverage. See
 * `apps/dashboard/src/features/hr/config/hr-settings/`.
 */
export class HrSettingsPage extends BasePage {
  readonly path = "/hr/settings";

  get leaveYearBasis(): Locator {
    return this.page.getByRole("combobox", { name: "Leave year follows", exact: true });
  }

  get escalationDays(): Locator {
    return this.page.getByRole("textbox", { name: "Escalate a stuck step after (days)" });
  }

  get save(): Locator {
    return this.page.getByRole("button", { name: "Save", exact: true });
  }
}
