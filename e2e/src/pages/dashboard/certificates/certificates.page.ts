import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/certificates/templates` and the editor a row opens: a draft's wording is saved, previewed and
 * activated, and "Draft with AI" fills it in.
 */
export class CertificateTemplatesPage extends BasePage {
  readonly path = "/certificates/templates";

  get table(): Locator {
    return this.page.getByRole("table", { name: "Certificate templates" });
  }

  editRow(name: string, version: number): Locator {
    return this.table.getByRole("link", { name: `Edit ${name}, version ${String(version)}` });
  }

  get wording(): Locator {
    return this.page.getByRole("textbox", { name: "Wording", exact: true });
  }

  get saveDraft(): Locator {
    return this.page.getByRole("button", { name: "Save draft", exact: true });
  }

  get preview(): Locator {
    return this.page.getByRole("button", { name: "Preview", exact: true });
  }

  get activate(): Locator {
    return this.page.getByRole("button", { name: "Activate", exact: true });
  }

  get aiInstructions(): Locator {
    return this.page.getByRole("textbox", { name: "What should the certificate say?" });
  }

  get draftWithAi(): Locator {
    return this.page.getByRole("button", { name: "Draft with AI", exact: true });
  }

  get aiLabel(): Locator {
    return this.page.getByText("AI draft", { exact: true });
  }

  /** A confirm's own button repeats the page's, so both are read inside the dialog. */
  confirmation(title: string): Locator {
    return this.page.getByRole("alertdialog", { name: title });
  }
}

/** `/certificates/settings`: the default approval chain and the dues rule. */
export class CertificateSettingsPage extends BasePage {
  readonly path = "/certificates/settings";

  approver(step: number): Locator {
    return this.page.getByRole("combobox", { name: `Step ${String(step)} approver` });
  }

  role(step: number): Locator {
    return this.page.getByRole("combobox", { name: `Step ${String(step)} role` });
  }

  option(name: string): Locator {
    return this.page.getByRole("option", { name, exact: true });
  }

  get clearDues(): Locator {
    return this.page.getByRole("switch", { name: "Transfer certificates need clear dues" });
  }

  get save(): Locator {
    return this.page.getByRole("button", { name: "Save", exact: true });
  }
}
