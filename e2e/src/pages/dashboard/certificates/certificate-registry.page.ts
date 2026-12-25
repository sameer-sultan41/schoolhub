import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";
import { CertificateListPage } from "./certificate-documents.page";

/** `/certificates/registry`: every issued certificate, a row named by its number. */
export class CertificateRegistryPage extends CertificateListPage {
  readonly path = "/certificates/registry";

  get table(): Locator {
    return this.page.getByRole("table", { name: "Issued certificates", exact: true });
  }

  row(serial: string): Locator {
    return this.table.getByRole("row").filter({ hasText: serial });
  }

  /** The PDF's button, in a row or in the dialog of a new certificate. */
  download(serial: string): Locator {
    return this.page.getByRole("button", { name: `Download ${serial}`, exact: true });
  }

  retry(serial: string): Locator {
    return this.page.getByRole("button", { name: `Retry the PDF of ${serial}`, exact: true });
  }

  /** The question a duplicate asks first. */
  get confirmation(): Locator {
    return this.page.getByRole("alertdialog");
  }
}

/** `/certificates/reports/{kind}`: up to four report tabs over one form. */
export class CertificateReportsPage extends BasePage {
  readonly path = "/certificates/reports";

  get sectionLinks(): Locator {
    return this.page.getByRole("navigation", { name: "Certificates sections" }).getByRole("link");
  }

  get kindTabs(): Locator {
    return this.page.getByRole("tablist", { name: "Report", exact: true }).getByRole("tab");
  }

  get from(): Locator {
    return this.page.getByLabel("From", { exact: true });
  }

  get to(): Locator {
    return this.page.getByLabel("To", { exact: true });
  }

  get run(): Locator {
    return this.page.getByRole("button", { name: "Run report", exact: true });
  }

  /** A report's table, captioned "{report} report". */
  table(report: string): Locator {
    return this.page.getByRole("table", { name: `${report} report`, exact: true });
  }

  exportButton(format: "CSV" | "XLSX" | "PDF"): Locator {
    return this.page.getByRole("button", { name: `Export ${format}`, exact: true });
  }
}
