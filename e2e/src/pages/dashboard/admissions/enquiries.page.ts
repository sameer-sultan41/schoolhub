import type { Locator } from "@playwright/test";
import { AdmissionsPage } from "./admissions-base.page";

/**
 * `/admissions/enquiries` — the enquiry list, quick capture ("New enquiry"), the duplicate
 * notice it turns into, and one enquiry's detail sheet (`?enquiry=<id>`). See
 * `apps/dashboard/src/features/admissions/enquiries/`.
 */
export class EnquiriesPage extends AdmissionsPage {
  readonly path = "/admissions/enquiries";
  protected readonly caption = "Admission enquiries";

  get newEnquiryButton(): Locator {
    return this.page.getByRole("button", { name: "New enquiry", exact: true });
  }

  /** Quick capture, and the duplicate notice that replaces it under the same title. */
  get captureDialog(): Locator {
    return this.page.getByRole("dialog", { name: "New enquiry", exact: true });
  }

  captureField(label: "Parent or guardian name" | "Phone" | "Email" | "Child's name"): Locator {
    return this.captureDialog.getByLabel(label, { exact: true });
  }

  get saveButton(): Locator {
    return this.captureDialog.getByRole("button", { name: "Save", exact: true });
  }

  get openExistingLink(): Locator {
    return this.captureDialog.getByRole("link", { name: "Open the existing enquiry" });
  }

  /** One enquiry's detail sheet. */
  get detailSheet(): Locator {
    return this.page.getByRole("dialog", { name: "Enquiry", exact: true });
  }
}
