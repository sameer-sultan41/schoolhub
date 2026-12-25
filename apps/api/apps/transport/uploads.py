"""Client-uploadable file purposes owned by transport (core/files/purposes.py)."""

from core.files.purposes import MEGABYTE, registry

VEHICLE_DOCUMENT = registry.register(
    "transport.vehicle-document",
    "A vehicle's registration or insurance document (transport.md §6).",
    mime_types={"image/jpeg", "image/png", "application/pdf"},
    max_size_bytes=10 * MEGABYTE,
    # Signed only by the vehicle's own download routes, never by `/files`.
    module_gated=True,
)

# Written by the export job, never uploaded by a client.
REPORT_EXPORT = registry.register(
    "transport.report-export",
    "A generated transport report (CSV, XLSX or PDF).",
    mime_types={
        "text/csv",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/pdf",
    },
    max_size_bytes=50 * MEGABYTE,
    # Signed only by `/transport-reports/exports/{job_id}:download`, for the requester.
    module_gated=True,
)
