import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/reports/schedules` and one schedule's page under it. */
export class ReportSchedulesPage extends BasePage {
  readonly path = "/reports/schedules";

  get search(): Locator {
    return this.page.getByRole("textbox", { name: "Search schedules", exact: true });
  }

  row(name: string): Locator {
    return this.page.getByRole("row").filter({ hasText: name });
  }

  schedule(name: string): Locator {
    return this.page.getByRole("link", { name, exact: true });
  }

  /** A list row's icon button, such as "Pause Monthly collection". */
  action(action: "Pause" | "Resume" | "Edit" | "Delete", name: string): Locator {
    return this.page.getByRole("button", { name: `${action} ${name}`, exact: true });
  }

  confirm(title: string): Locator {
    return this.page.getByRole("alertdialog", { name: title, exact: true });
  }

  /** Opens a run onto its recipients. */
  get showRecipients(): Locator {
    return this.page.getByRole("button", { name: /^Show the recipients of/ });
  }

  recipient(name: string): Locator {
    return this.page
      .getByRole("list", { name: /^Recipients of/ })
      .getByRole("listitem")
      .filter({ hasText: name });
  }
}
