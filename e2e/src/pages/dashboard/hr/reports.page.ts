import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/hr/reports/{kind}` — six report tabs over one filter form; a report runs from its link or
 * "Run report", exports through a job, and offers an AI summary ("AI-generated, read-only")
 * beside the advisory "Patterns worth a look" panel. See `apps/dashboard/src/features/hr/reports/`.
 */
export class HrReportsPage extends BasePage {
  readonly path = "/hr/reports/leave-register";

  /** A report's table, captioned "{report} report". */
  table(report: string): Locator {
    return this.page.getByRole("table", { name: `${report} report` });
  }

  exportButton(format: "CSV" | "XLSX" | "PDF"): Locator {
    return this.page.getByRole("button", { name: `Export ${format}`, exact: true });
  }

  get summarize(): Locator {
    return this.page.getByRole("button", { name: "Summarize report", exact: true });
  }

  get summaryTitle(): Locator {
    return this.page.getByText("AI summary", { exact: true });
  }

  get anomaliesTitle(): Locator {
    return this.page.getByText("Patterns worth a look", { exact: true });
  }
}

/** `/hr/lop` — unpaid leave days per staff member for a date range and campus, for payroll.
 * See `apps/dashboard/src/features/hr/lop/`. */
export class HrLopPage extends BasePage {
  readonly path = "/hr/lop";

  get table(): Locator {
    return this.page.getByRole("table", { name: "Unpaid leave report" });
  }

  async chooseCampus(name: string): Promise<void> {
    await this.page.getByRole("combobox", { name: "Campus", exact: true }).click();
    await this.page.getByRole("option", { name, exact: true }).click();
  }
}
