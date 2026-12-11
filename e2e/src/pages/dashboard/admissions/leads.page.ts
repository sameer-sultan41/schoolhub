import type { Locator } from "@playwright/test";
import { AdmissionsPage } from "./admissions-base.page";

/**
 * `/admissions/leads` — the lead queue (soonest follow-up first), a row's stage update and its
 * convert-to-application dialog. See `apps/dashboard/src/features/admissions/leads/`.
 */
export class LeadsPage extends AdmissionsPage {
  readonly path = "/admissions/leads";
  protected readonly caption = "Admission leads";

  stageButton(studentName: string): Locator {
    return this.page.getByRole("button", { name: `Update stage for ${studentName}`, exact: true });
  }

  convertButton(studentName: string): Locator {
    return this.page.getByRole("button", {
      name: `Convert ${studentName} to an application`,
      exact: true,
    });
  }

  stageDialog(studentName: string): Locator {
    return this.page.getByRole("dialog", { name: `Update ${studentName}`, exact: true });
  }

  convertDialog(studentName: string): Locator {
    return this.page.getByRole("dialog", {
      name: `Convert ${studentName} to an application`,
      exact: true,
    });
  }

  /** A select in an open dialog; Radix triggers render as `combobox`, named by their label. */
  dialogSelect(dialog: Locator, label: "Stage" | "Campaign" | "Campus"): Locator {
    return dialog.getByRole("combobox", { name: label, exact: true });
  }
}
