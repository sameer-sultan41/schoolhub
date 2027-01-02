import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/inventory/purchase-orders`, its approvals and one order's page, with the dialogs that write,
 * decide on, receive and bill an order. See `apps/dashboard/src/features/inventory/purchase-orders/`.
 */
export class PurchaseOrdersPage extends BasePage {
  readonly path = "/inventory/purchase-orders";
  readonly approvalsPath = "/inventory/purchase-orders/approvals";

  orderLink(number: string): Locator {
    return this.page.getByRole("link", { name: number, exact: true });
  }

  /** The order's row in the list. */
  listRow(number: string): Locator {
    return this.page.getByRole("row").filter({ has: this.orderLink(number) });
  }

  orderHeading(number: string): Locator {
    return this.page.getByRole("heading", { name: number, exact: true });
  }

  /** A button of the page; a dialog's own button of the same name is `dialogButton`. */
  action(name: string): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  text(text: string): Locator {
    return this.page.getByText(text, { exact: true });
  }

  /** The open form dialog. */
  get dialog(): Locator {
    return this.page.getByRole("dialog");
  }

  /** The open yes-or-no dialog. */
  get question(): Locator {
    return this.page.getByRole("alertdialog");
  }

  dialogButton(name: string): Locator {
    return this.dialog.getByRole("button", { name, exact: true });
  }

  field(name: string): Locator {
    return this.dialog.getByRole("textbox", { name, exact: true });
  }

  async choose(select: string, option: string): Promise<void> {
    await this.dialog.getByRole("combobox", { name: select, exact: true }).click();
    await this.page.getByRole("option", { name: option, exact: true }).click();
  }

  /** A line's open search. Its name changes once an item is chosen, while it is still closing. */
  get stockPicker(): Locator {
    return this.page.getByRole("dialog", { name: /^Choose (a|another) stock item$/ });
  }

  get offeredStockItems(): Locator {
    return this.stockPicker.getByRole("listitem").getByRole("button");
  }

  async openStockPicker(): Promise<void> {
    await this.dialogButton("Choose a stock item").click();
  }

  async searchStockItems(text: string): Promise<void> {
    await this.stockPicker
      .getByRole("textbox", { name: "Search stock items", exact: true })
      .fill(text);
  }

  get totals(): Locator {
    return this.page.getByRole("group", { name: "Totals", exact: true });
  }

  /** A row holding `text` of one of the order page's tables. */
  tableRow(
    table: "Deliveries" | "Ordered, received and billed" | "Supplier invoices",
    text: string,
  ): Locator {
    return this.page
      .getByRole("table", { name: table, exact: true })
      .getByRole("row")
      .filter({ hasText: text });
  }

  /** The figure named `label` in the comparison of ordered, received and billed. */
  figure(label: string): Locator {
    return this.page
      .getByRole("term")
      .filter({ hasText: new RegExp(`^${label}$`) })
      .locator("xpath=following-sibling::dd");
  }

  /** Presses a page action and answers its question with `confirm`. */
  async confirmAction(name: string, confirm: string): Promise<void> {
    await this.action(name).click();
    await this.question.getByRole("button", { name: confirm, exact: true }).click();
  }

  async markAsOrdered(orderDate: string): Promise<void> {
    await this.action("Mark as ordered").click();
    await this.dialog.getByLabel("Order date", { exact: true }).fill(orderDate);
    await this.dialogButton("Mark as ordered").click();
  }

  async receive(options: { receivedOn: string; item: string; quantity?: string }): Promise<void> {
    await this.action("Receive goods").click();
    await this.dialog.getByLabel("Received on", { exact: true }).fill(options.receivedOn);
    if (options.quantity !== undefined) await this.field(options.item).fill(options.quantity);
    await this.dialogButton("Receive").click();
  }

  async recordInvoice(options: { number: string; date: string; amount: string }): Promise<void> {
    await this.action("Record invoice").click();
    await this.field("Invoice number").fill(options.number);
    await this.dialog.getByLabel("Invoice date", { exact: true }).fill(options.date);
    await this.field("Net amount").fill(options.amount);
    await this.dialogButton("Save").click();
  }
}
