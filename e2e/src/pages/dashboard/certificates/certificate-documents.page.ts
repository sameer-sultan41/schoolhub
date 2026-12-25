import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** What the documents list, the approval queue and the registry share: rows that open a sheet, a
 * row's menu, and dialogs. `document` is a row's name in words, such as "Good character for Ayesha
 * Khan", or a certificate's number. */
export abstract class CertificateListPage extends BasePage {
  abstract get table(): Locator;

  /** The button that opens a document's sheet. */
  open(document: string): Locator {
    return this.table.getByRole("button", { name: `Open ${document}`, exact: true });
  }

  select(document: string): Locator {
    return this.table.getByRole("checkbox", { name: `Select ${document}`, exact: true });
  }

  /** The open sheet or dialog, by its title. */
  dialog(title: string): Locator {
    return this.page.getByRole("dialog", { name: title, exact: true });
  }

  /** A button read inside its dialog, since the page behind may have one of the same name. */
  submit(dialog: Locator, label: string): Locator {
    return dialog.getByRole("button", { name: label, exact: true });
  }

  /** Picks `option` in the select named `label`. */
  async pick(label: string, option: string): Promise<void> {
    await this.page.getByRole("combobox", { name: label, exact: true }).click();
    await this.page.getByRole("option", { name: option, exact: true }).click();
  }

  /** Opens a row's menu and picks an action. */
  async act(document: string, action: string): Promise<void> {
    await this.page.getByRole("button", { name: `Actions for ${document}`, exact: true }).click();
    await this.page.getByRole("menuitem", { name: action, exact: true }).click();
  }
}

/** `/certificates/documents`: every prepared document, and preparing one or a group. */
export class CertificateDocumentsPage extends CertificateListPage {
  readonly path = "/certificates/documents";

  get table(): Locator {
    return this.page.getByRole("table", { name: "Prepared documents" });
  }

  status(name: string): Locator {
    return this.page.getByRole("tab", { name, exact: true });
  }

  get prepare(): Locator {
    return this.page.getByRole("button", { name: "Prepare document", exact: true });
  }

  get prepareGroup(): Locator {
    return this.page.getByRole("button", { name: "Prepare for a group", exact: true });
  }

  get issueSelected(): Locator {
    return this.page.getByRole("button", { name: "Issue selected", exact: true });
  }

  /** Picks a student in the open preparation. */
  async chooseStudent(name: string): Promise<void> {
    await this.page.getByRole("button", { name: "Choose a student", exact: true }).click();
    await this.page.getByRole("button", { name }).click();
  }
}

/** `/certificates/approvals`: the documents waiting for the signed-in approver. */
export class CertificateApprovalsPage extends CertificateListPage {
  readonly path = "/certificates/approvals";

  get table(): Locator {
    return this.page.getByRole("table", { name: "Documents waiting for your decision" });
  }

  decide(document: string, decision: "Approve" | "Reject"): Locator {
    return this.table.getByRole("button", { name: `${decision} ${document}`, exact: true });
  }

  get approveSelected(): Locator {
    return this.page.getByRole("button", { name: "Approve selected", exact: true });
  }

  get sectionLinks(): Locator {
    return this.page.getByRole("navigation", { name: "Certificates sections" }).getByRole("link");
  }
}
