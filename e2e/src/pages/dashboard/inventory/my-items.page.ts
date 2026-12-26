import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/inventory/my-items` — what the signed-in staff member holds, and "Report a fault". */
export class MyItemsPage extends BasePage {
  readonly path = "/inventory/my-items";

  /** The tabs above the inventory screens: only the sections the viewer may open. */
  get sectionTabs(): Locator {
    return this.page
      .getByRole("navigation", { name: "Inventory sections", exact: true })
      .getByRole("link");
  }

  /** The held item with this tag. */
  item(tag: string): Locator {
    return this.page
      .getByRole("list", { name: "Items you hold", exact: true })
      .getByRole("listitem")
      .filter({ hasText: tag });
  }

  reportButton(tag: string): Locator {
    return this.item(tag).getByRole("button", { name: `Report a fault on ${tag}`, exact: true });
  }

  reportDialog(tag: string): Locator {
    return this.page.getByRole("dialog", { name: `Report a fault on ${tag}`, exact: true });
  }
}
