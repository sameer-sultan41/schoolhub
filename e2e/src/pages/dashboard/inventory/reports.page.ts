import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/inventory/reports` — seven reports over one filter form, their totals, and an export through a
 * job. See `apps/dashboard/src/features/inventory/reports/`.
 */
export class InventoryReportsPage extends BasePage {
  readonly path = "/inventory/reports";

  /** A report's table, captioned "{report} report". */
  table(report: string): Locator {
    return this.page.getByRole("table", { name: `${report} report`, exact: true });
  }

  /** A body row of `report` holding `text`. */
  row(report: string, text: string): Locator {
    return this.table(report).getByRole("row").filter({ hasText: text });
  }

  get totals(): Locator {
    return this.page.getByRole("group", { name: "Totals", exact: true });
  }

  exportButton(format: "CSV" | "XLSX" | "PDF"): Locator {
    return this.page.getByRole("button", { name: `Export ${format}`, exact: true });
  }

  async choose(filter: "Report" | "Campus", option: string): Promise<void> {
    await this.page.getByRole("combobox", { name: filter, exact: true }).click();
    await this.page.getByRole("option", { name: option, exact: true }).click();
  }
}
