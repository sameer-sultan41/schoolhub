"""Client-uploadable file purposes owned by this module (core/files/purposes.py).

Module-gated: applicant documents are served only through the module's own
record-gated endpoints. Public-uploadable: an applicant with no account uploads
them through the application token (ADR-0043).
"""

from core.files.purposes import MEGABYTE, registry

APPLICATION_DOCUMENT = registry.register(
    "admissions.application-document",
    "An applicant's document (birth certificate, photo, transfer certificate, report card, ID).",
    mime_types={"image/jpeg", "image/png", "application/pdf"},
    max_size_bytes=10 * MEGABYTE,
    module_gated=True,
    public_uploadable=True,
)
