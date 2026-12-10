import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/hr/my-leave` — the signed-in staff member's balances (one card per leave type), their
 * requests (status and type filters, a row's timeline in a sheet, Cancel before the start) and
 * New request. See `apps/dashboard/src/features/hr/my-leave/`.
 */
export class HrMyLeavePage extends BasePage {
  readonly path = "/hr/my-leave";

  get balances(): Locator {
    return this.page.getByRole("region", { name: "Balances" });
  }

  balance(type: string): Locator {
    return this.balances.getByRole("listitem").filter({ hasText: type });
  }

  get table(): Locator {
    return this.page.getByRole("table", { name: "My leave requests" });
  }

  row(text: string | RegExp): Locator {
    return this.table.getByRole("row").filter({ hasText: text });
  }

  get newRequest(): Locator {
    return this.page.getByRole("button", { name: "New request" });
  }

  get dialog(): Locator {
    return this.page.getByRole("dialog", { name: "Request leave" });
  }

  get typeSelect(): Locator {
    return this.dialog.getByRole("combobox", { name: "Leave type" });
  }

  option(name: string): Locator {
    return this.page.getByRole("option", { name, exact: true });
  }

  get from(): Locator {
    return this.dialog.getByLabel("From");
  }

  get to(): Locator {
    return this.dialog.getByLabel("To");
  }

  get dayPart(): Locator {
    return this.dialog.getByRole("combobox", { name: "Day part" });
  }

  get reason(): Locator {
    return this.dialog.getByLabel("Reason");
  }

  get submit(): Locator {
    return this.dialog.getByRole("button", { name: "Submit request" });
  }

  /** A row's Open or Cancel button ("Cancel the {type} request from {date}"). */
  rowAction(row: string | RegExp, action: "Open" | "Cancel"): Locator {
    return this.row(row).getByRole("button", { name: new RegExp(`^${action} the `) });
  }

  get cancelDialog(): Locator {
    return this.page.getByRole("alertdialog");
  }

  get confirmCancel(): Locator {
    return this.cancelDialog.getByRole("button", { name: "Cancel request" });
  }

  timeline(type: string): Locator {
    return this.page.getByRole("dialog", { name: `${type} request` });
  }
}
