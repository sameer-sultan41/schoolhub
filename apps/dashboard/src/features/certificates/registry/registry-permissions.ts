import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";

import { hasPermission } from "@/lib/permissions";
import type { IssuedCertificate } from "@/services";

/** Reads the registry and downloads its PDFs, on its own screen and on a profile. */
export const CERTIFICATE_VIEW: PermissionKey = "certificates.document.view";
/** Issues a document or a duplicate, and makes a PDF again. */
export const CERTIFICATE_ISSUE: PermissionKey = "certificates.certificate.issue";
export const CERTIFICATE_REVOKE: PermissionKey = "certificates.certificate.revoke";

/** What can be done to one certificate, from its row and from its sheet. */
export type CertificateAction = "duplicate" | "revoke";
export type OnCertificateAction = (
  action: CertificateAction,
  certificate: IssuedCertificate,
) => void;

/** The actions the viewer's keys and the certificate's state both allow: nothing on a revoked
 * one, and no duplicate of a duplicate. An expired one can be duplicated, as the API allows; the
 * dialog says that the copy is expired too. */
export function allowedCertificateActions(
  user: AuthenticatedUser | undefined,
  { status, is_duplicate: isDuplicate }: Pick<IssuedCertificate, "status" | "is_duplicate">,
): CertificateAction[] {
  if (status !== "issued") return [];
  const actions: CertificateAction[] = [];
  if (!isDuplicate && hasPermission(user, CERTIFICATE_ISSUE)) actions.push("duplicate");
  if (hasPermission(user, CERTIFICATE_REVOKE)) actions.push("revoke");
  return actions;
}
