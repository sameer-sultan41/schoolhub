import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/library/stock-audits` and one audit's page: the scan field, the lists of differences and the
 * close. See `apps/dashboard/src/features/library/stock-audits/`.
 */
export class StockAuditsPage extends BasePage {
  readonly path = "/library/stock-audits";

  button(name: string): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  get startDialog(): Locator {
    return this.page.getByRole("dialog", { name: "Start audit", exact: true });
  }

  get codeField(): Locator {
    return this.page.getByLabel("Barcode or accession number", { exact: true });
  }

  /** One of the three lists' tabs, with its size. */
  tab(name: "Missing" | "Unexpected" | "On loan", count: number): Locator {
    return this.page.getByRole("tab", { name: `${name} (${count})`, exact: true });
  }

  missingCopy(accessionNo: string): Locator {
    return this.page
      .getByRole("list", { name: "Missing", exact: true })
      .getByRole("listitem")
      .filter({ hasText: accessionNo });
  }

  /** Types a code and Enter into whatever has the focus, as a scanner does. */
  async scan(code: string): Promise<void> {
    await this.page.keyboard.type(code);
    await this.page.keyboard.press("Enter");
  }

  async choose(trigger: Locator, option: string): Promise<void> {
    await trigger.click();
    await this.page.getByRole("option", { name: option, exact: true }).click();
  }

  get closeConfirm(): Locator {
    return this.page.getByRole("alertdialog", { name: "Close this stock audit?", exact: true });
  }
}
