"""File purposes owned by the reporting module (core/files/purposes.py)."""

from core.exports import tabular
from core.files.purposes import MEGABYTE, registry

_MIME_TYPES = {mime_type for mime_type, _ in tabular.FORMATS.values()}

# Made by the export job, never uploaded. module_gated: only `/report-exports/{job_id}:download`
# signs it, for the person who asked.
REPORT_EXPORT = registry.register(
    "reports.export",
    "A report exported from the report catalog.",
    mime_types=_MIME_TYPES,
    max_size_bytes=50 * MEGABYTE,
    module_gated=True,
)

# One recipient's file of a scheduled report. module_gated: only
# `/report-deliveries/{id}:download` signs it, for that recipient.
REPORT_DELIVERY = registry.register(
    "reports.delivery",
    "A scheduled report made for one recipient.",
    mime_types=_MIME_TYPES,
    max_size_bytes=50 * MEGABYTE,
    module_gated=True,
)
