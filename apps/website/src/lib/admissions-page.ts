import { z } from "zod";
import { TRACKING_PATH } from "@/lib/application-token";
import { QUERY_OR_FRAGMENT_PATTERN } from "@/lib/regex";
import type { PublicTenant } from "@/themes/types";

/** The feature key the API lists in `enabled_modules` while the school has admissions on. */
export const ADMISSIONS_MODULE = "module.admissions";

export function admissionsEnabled(tenant: PublicTenant): boolean {
  return tenant.enabled_modules.includes(ADMISSIONS_MODULE);
}

/** Whether `path`, query and fragment aside, is the tracking page. */
export function isTrackingPath(path: string): boolean {
  return (path.split(QUERY_OR_FRAGMENT_PATTERN)[0] ?? "") === TRACKING_PATH;
}

const enquiryProps = z.object({ form: z.literal("admission_enquiry") });

/**
 * Whether a page carries a form that works only on the platform subdomain (D2b): the online
 * application, or the contact section set to the admission enquiry. The school names the page,
 * so the renderer asks the page, never a fixed path.
 */
export function hostsAdmissionsForm(page: {
  sections: readonly { type: string; props: unknown }[];
}): boolean {
  return page.sections.some(
    (section) =>
      section.type === "application_form" ||
      (section.type === "contact_form" && enquiryProps.safeParse(section.props).success),
  );
}
