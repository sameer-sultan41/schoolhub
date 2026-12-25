import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/library/desk` and the loans, members and fines lists beside it. See
 * `apps/dashboard/src/features/library/{desk,loans,members,fines}/`.
 */
export class LibraryCirculationPage extends BasePage {
  readonly path = "/library/desk";

  get memberBox(): Locator {
    return this.page.getByLabel("Member number", { exact: true });
  }

  /** Issue's copy box comes first, then Return's; Issue has none until a member is found. */
  get copyBoxes(): Locator {
    return this.page.getByLabel("Copy barcode or accession number", { exact: true });
  }

  text(text: string | RegExp): Locator {
    return this.page.getByText(text, { exact: true });
  }

  button(name: string): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  link(name: string): Locator {
    return this.page.getByRole("link", { name, exact: true });
  }

  radio(name: string): Locator {
    return this.page.getByRole("radio", { name, exact: true });
  }

  dialog(name: string): Locator {
    return this.page.getByRole("dialog", { name, exact: true });
  }

  /** What a scanner does: type into whatever holds the focus, then Enter. */
  async scan(code: string): Promise<void> {
    await this.page.keyboard.type(code);
    await this.page.keyboard.press("Enter");
  }
}
