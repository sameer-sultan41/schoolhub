import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";

import { CERTIFICATE_ISSUE } from "@/features/certificates/registry/registry-permissions";
import { hasPermission } from "@/lib/permissions";
import type { CertificateDocumentRow, CertificateDocumentStatus } from "@/services";

export const DOCUMENT_GENERATE: PermissionKey = "certificates.document.generate";
export const DOCUMENT_REASSIGN: PermissionKey = "certificates.document.reassign";
/** Reads the template's merge fields, which the prepare and edit forms are made of. */
export const TEMPLATE_VIEW: PermissionKey = "certificates.template.view";

/** What can be done to one document, from its row and from its sheet. Another action needs a rule
 * here, a label under `certificates.documents.actions` and a case in `DocumentActionDialog`. */
export type DocumentAction = "edit" | "submit" | "reassign" | "issue" | "cancel";

interface DocumentActionRule {
  /** Every key the viewer must hold. */
  keys: readonly PermissionKey[];
  statuses: readonly CertificateDocumentStatus[];
}

const RULES: Record<DocumentAction, DocumentActionRule> = {
  edit: { keys: [DOCUMENT_GENERATE, TEMPLATE_VIEW], statuses: ["draft"] },
  submit: { keys: [DOCUMENT_GENERATE], statuses: ["draft"] },
  reassign: { keys: [DOCUMENT_REASSIGN], statuses: ["pending_approval"] },
  issue: { keys: [CERTIFICATE_ISSUE], statuses: ["approved"] },
  cancel: { keys: [DOCUMENT_GENERATE], statuses: ["draft", "pending_approval", "approved"] },
};
const ACTIONS = Object.keys(RULES) as DocumentAction[];

/** The actions the viewer's keys and the document's state both allow. */
export function allowedDocumentActions(
  user: AuthenticatedUser | undefined,
  document: Pick<CertificateDocumentRow, "status">,
): DocumentAction[] {
  return ACTIONS.filter((action) => {
    const { keys, statuses } = RULES[action];
    return statuses.includes(document.status) && keys.every((key) => hasPermission(user, key));
  });
}

/** The actions several ticked documents can have at once. */
export const BULK_DOCUMENT_ACTIONS = [
  "submit",
  "issue",
] as const satisfies readonly DocumentAction[];
export type BulkDocumentAction = (typeof BULK_DOCUMENT_ACTIONS)[number];

/** Whether the viewer has any use for the tick boxes. */
export function canTickDocuments(user: AuthenticatedUser | undefined): boolean {
  return BULK_DOCUMENT_ACTIONS.some((action) =>
    RULES[action].keys.every((key) => hasPermission(user, key)),
  );
}

/** Whether the viewer may prepare documents, one or many. */
export function canPrepareDocuments(user: AuthenticatedUser | undefined): boolean {
  return hasPermission(user, DOCUMENT_GENERATE) && hasPermission(user, TEMPLATE_VIEW);
}

/** Opens an action's dialog for a document. */
export type OnDocumentAction = (action: DocumentAction, document: CertificateDocumentRow) => void;
