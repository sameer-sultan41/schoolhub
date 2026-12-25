import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/library/reports`: a tab per report the viewer may read, its filters, totals and rows. */
export class LibraryReportsPage extends BasePage {
  readonly path = "/library/reports";

  get tabs(): Locator {
    return this.page.getByRole("tablist", { name: "Reports", exact: true }).getByRole("tab");
  }

  /** A report's table, captioned "{report} report". */
  table(report: string): Locator {
    return this.page.getByRole("table", { name: `${report} report`, exact: true });
  }
}
