"""Permission keys for the certificates module: docs/03-modules/certificates-documents.md §4.

Mirrors that table, including the two keys the design added to it:

- `certificates.document.reassign`: hand a stuck approval step to someone else, or skip it.
- `certificates.revocation.view`: who revoked a certificate and why. The reason can be
  sensitive, so holding `certificates.document.view` does not show it.

"Own" and class scoping in §4 are the role's record scope (ADR-0031), not part of a key.
"""

from core.rbac.registry import registry

TEMPLATE_VIEWERS = ("school_admin", "hr_staff", "principal", "class_teacher", "it_admin")
TEMPLATE_EDITORS = ("school_admin", "it_admin")
PREPARERS = ("school_admin", "hr_staff", "class_teacher")
DOCUMENT_VIEWERS = ("school_admin", "hr_staff", "principal", "class_teacher")
APPROVERS = ("principal", "school_admin")
SCHOOL_ADMIN = ("school_admin",)
REQUESTERS = ("student", "guardian")
REVOCATION_VIEWERS = ("school_owner", "principal", "school_admin")

registry.register(
    "certificates.template.view", "See certificate and letter templates.", TEMPLATE_VIEWERS
)
registry.register(
    "certificates.template.create", "Create certificate and letter templates.", TEMPLATE_EDITORS
)
registry.register(
    "certificates.template.update",
    "Edit and activate certificate and letter templates.",
    TEMPLATE_EDITORS,
)
registry.register(
    "certificates.template.delete", "Deactivate certificate and letter templates.", SCHOOL_ADMIN
)
registry.register(
    "certificates.document.generate", "Prepare a document and send it for approval.", PREPARERS
)
registry.register(
    "certificates.document.view",
    "See prepared documents and issued certificates.",
    DOCUMENT_VIEWERS,
)
registry.register(
    "certificates.document.reassign", "Reassign or skip a stuck approval step.", SCHOOL_ADMIN
)
registry.register(
    "certificates.certificate.request", "Ask the school for a certificate.", REQUESTERS
)
registry.register(
    "certificates.certificate.approve", "Approve or reject a prepared certificate.", APPROVERS
)
registry.register("certificates.certificate.issue", "Issue an approved certificate.", SCHOOL_ADMIN)
registry.register("certificates.certificate.revoke", "Revoke an issued certificate.", APPROVERS)
registry.register("certificates.certificate.export", "Export the certificate registry.", APPROVERS)
registry.register(
    "certificates.revocation.view",
    "See who revoked a certificate and the reason.",
    REVOCATION_VIEWERS,
)
