import { z } from "zod";

import { isIsoDate } from "@/lib/helpers";

/** `:issue`: the last day the certificate is valid, or blank for no expiry. The field has the API's
 * name, so its refusal lands on the input. */
export function createCertificateIssueSchema({ invalidDate }: { invalidDate: string }) {
  return z.object({
    expires_at: z.string().refine((value) => value === "" || isIsoDate(value), invalidDate),
  });
}
export type CertificateIssueFormValues = z.infer<ReturnType<typeof createCertificateIssueSchema>>;
