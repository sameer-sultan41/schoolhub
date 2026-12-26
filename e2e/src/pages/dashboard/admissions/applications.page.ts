import type { Locator } from "@playwright/test";
import { AdmissionsPage } from "./admissions-base.page";

/**
 * `/admissions/applications` and an application's own page: entering one, editing it and
 * submitting it. See `apps/dashboard/src/features/admissions/applications/`.
 */
export class AdmissionApplicationsPage extends AdmissionsPage {
  readonly path = "/admissions/applications";
  protected readonly caption = "Applications";

  /** A button outside any dialog. */
  action(name: "New application" | "Edit" | "Submit application" | "Start review"): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  dialog(name: "New application" | "Edit application"): Locator {
    return this.page.getByRole("dialog", { name, exact: true });
  }

  dialogSelect(dialog: Locator, label: string): Locator {
    return dialog.getByRole("combobox", { name: label, exact: true });
  }
}
