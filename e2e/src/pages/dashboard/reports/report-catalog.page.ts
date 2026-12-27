import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/reports`: every report the viewer can run, by the part of the school it belongs to. */
export class ReportCatalogPage extends BasePage {
  readonly path = "/reports";

  get search(): Locator {
    return this.page.getByRole("textbox", { name: "Search reports", exact: true });
  }

  area(name: string): Locator {
    return this.page.getByRole("region", { name, exact: true });
  }

  report(title: string): Locator {
    return this.page.getByRole("link", { name: title, exact: true });
  }

  /** The question panel's field. */
  get question(): Locator {
    return this.page.getByRole("textbox", { name: "Ask for a report", exact: true });
  }

  /** The report a question was read as, with its filters and rows. */
  answer(title: string): Locator {
    return this.page.getByRole("region", { name: title, exact: true });
  }

  get suggestions(): Locator {
    return this.page.getByRole("list", { name: "Suggested reports", exact: true });
  }
}
