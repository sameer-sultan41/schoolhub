import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/reports/{key}`: one report's filters, chart, table and exports. */
export class ReportRunnerPage extends BasePage {
  readonly path = "/reports/fees.collection-by-method";

  /** A report's table, captioned "{report} report". */
  table(report: string): Locator {
    return this.page.getByRole("table", { name: `${report} report`, exact: true });
  }

  /** A body row of `report` holding `text`. */
  row(report: string, text: string): Locator {
    return this.table(report)
      .getByRole("row")
      .filter({ has: this.page.getByRole("cell") })
      .filter({ hasText: text });
  }

  chart(report: string): Locator {
    return this.page.getByRole("img", { name: `Chart of ${report}` });
  }

  exportButton(format: "CSV" | "XLSX" | "PDF"): Locator {
    return this.page.getByRole("button", { name: `Export ${format}`, exact: true });
  }

  select(name: string): Locator {
    return this.page.getByRole("combobox", { name, exact: true });
  }

  async choose(name: string, option: string): Promise<void> {
    await this.select(name).click();
    await this.page.getByRole("option", { name: option, exact: true }).click();
  }

  /** The button that opens a reference filter's choices, while none is picked. */
  referenceFilter(name: string): Locator {
    return this.page.getByRole("button", { name: `Choose: ${name}`, exact: true });
  }

  referenceSearch(name: string): Locator {
    return this.page.getByRole("textbox", { name: `Search: ${name}`, exact: true });
  }

  referenceOption(name: string): Locator {
    return this.page.getByRole("listitem").getByRole("button", { name, exact: true });
  }
}
