"""File purposes owned by the reporting module (core/files/purposes.py)."""

from core.exports import tabular
from core.files.purposes import MEGABYTE, registry

# Made by the export job, never uploaded. module_gated: only `/report-exports/{job_id}:download`
# signs it, for the person who asked.
REPORT_EXPORT = registry.register(
    "reports.export",
    "A report exported from the report catalog.",
    mime_types={mime_type for mime_type, _ in tabular.FORMATS.values()},
    max_size_bytes=50 * MEGABYTE,
    module_gated=True,
)
