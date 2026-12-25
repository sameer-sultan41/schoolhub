"""Upload purposes owned by the certificates_documents module."""

from core.files.purposes import MEGABYTE, registry

# module_gated: a signature image is not something every holder of platform.file.view may fetch.
SIGNATURE = registry.register(
    "certificates.signature",
    "Signature image printed on a certificate.",
    mime_types={"image/png", "image/jpeg"},
    max_size_bytes=2 * MEGABYTE,
    module_gated=True,
)
