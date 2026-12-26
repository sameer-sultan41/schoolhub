import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

type Decision = "Approve" | "Reject";
type Override =
  "Reassign step" | "Approve as administrator" | "Reject as administrator" | "Take back leave";

/**
 * `/hr/approvals` — staff leave requests awaiting the viewer's decision ("Awaiting me"), or, for
 * HR, every pending request ("All pending") or approved leave ("Approved"). A row carries "Approve/Reject the leave request for
 * {name}" (a rejection needs a comment); rows selected together are approved in one go with a
 * result per request; HR's menu reassigns a step or decides it as administrator, each with a
 * reason. See `apps/dashboard/src/features/hr/approvals/`.
 */
export class HrApprovalsPage extends BasePage {
  readonly path = "/hr/approvals";

  get table(): Locator {
    return this.page.getByRole("table", {
      name: /^(Staff leave requests awaiting approval|Approved staff leave)$/,
    });
  }

  row(text: string | RegExp): Locator {
    return this.table.getByRole("row").filter({ hasText: text });
  }

  decide(name: string, decision: Decision): Locator {
    return this.page.getByRole("button", {
      name: `${decision} the leave request for ${name}`,
      exact: true,
    });
  }

  select(name: string): Locator {
    return this.row(name).getByRole("checkbox", { name: "Select this request" });
  }

  get approveSelected(): Locator {
    return this.page.getByRole("button", { name: /^Approve selected/ });
  }

  /** The open dialog, named by its title. */
  dialog(title: string | RegExp): Locator {
    return this.page.getByRole("dialog", { name: title });
  }

  /** A dialog's submit, scoped so it never matches the row button of the same name. */
  submit(dialog: Locator, label: string): Locator {
    return dialog.getByRole("button", { name: label, exact: true });
  }

  /** Switches to another view of the requests. */
  async showQueue(name: "Awaiting me" | "All pending" | "Approved"): Promise<void> {
    await this.page.getByRole("combobox", { name: "Show", exact: true }).click();
    await this.page.getByRole("option", { name, exact: true }).click();
  }

  /** Opens a row's HR menu and picks one of its overrides. */
  async override(name: string, action: Override): Promise<void> {
    await this.page
      .getByRole("button", { name: `HR actions for the leave request of ${name}`, exact: true })
      .click();
    await this.page.getByRole("menuitem", { name: action, exact: true }).click();
  }
}
