"""Upload purposes owned by the certificates_documents module."""

from core.exports import tabular
from core.files.purposes import MEGABYTE, registry

# module_gated: a signature image is not something every holder of platform.file.view may fetch.
SIGNATURE = registry.register(
    "certificates.signature",
    "Signature image printed on a certificate.",
    mime_types={"image/png", "image/jpeg"},
    max_size_bytes=2 * MEGABYTE,
    module_gated=True,
)

# Attached to a document by `registry.pdfs` only. module_gated: a download goes through a route that
# checks who may have this certificate.
CERTIFICATE_PDF = registry.register(
    "certificates.issued-pdf",
    "Frozen PDF of an issued certificate.",
    mime_types={"application/pdf"},
    max_size_bytes=10 * MEGABYTE,
    module_gated=True,
)

# module_gated: a file may hold revocation reasons, so `reports` serves it, to its requester only.
REPORT_EXPORT = registry.register(
    "certificates.report-export",
    "A certificate report exported by a job.",
    mime_types={mime_type for mime_type, _ in tabular.FORMATS.values()},
    max_size_bytes=25 * MEGABYTE,
    module_gated=True,
)
