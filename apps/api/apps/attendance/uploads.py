"""Client-uploadable file purposes owned by this module (core/files/purposes.py).

Declared here rather than in a settings dict, exactly as permission keys are
declared in `permissions.py` and feature flags in `features.py` — the structure
`core/files/purposes.py` exists to enforce after `staff.photo` and two others
were used by a service and never registered, so every staff upload 422'd.
`services` references the returned spec's `.key` instead of retyping the string,
so declaring a purpose and using one are the same symbol.
"""

from core.files.purposes import MEGABYTE, registry

LEAVE_ATTACHMENT = registry.register(
    "attendance.leave-attachment",
    "A document supporting a leave request — typically a medical note (§6).",
    mime_types={"image/jpeg", "image/png", "application/pdf"},
    max_size_bytes=10 * MEGABYTE,
    # Often a medical note: signed only by `/leave-requests/{id}/attachment:download`, under
    # the request's own scope, never by the generic `/files` (ADR-0021, lesson L29).
    module_gated=True,
    portal_uploadable=True,
)

# Server-generated, never client-uploaded — `create_ready_file` writes it with
# the bytes already in hand. Registered here anyway so the purpose is declared in
# the one place this module declares purposes, rather than as a bare string in a
# task; `core/files/purposes.py`'s header is the argument for that.
REPORT_EXPORT = registry.register(
    "attendance.report-export",
    "A generated §13 attendance report (CSV, XLSX or PDF).",
    mime_types={
        "text/csv",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/pdf",
    },
    max_size_bytes=50 * MEGABYTE,
    # Signed only by `/attendance-report-exports/{job_id}:download`, for the requester.
    module_gated=True,
)

# The historical-attendance import §9 describes. Client-uploaded, unlike the
# export above, so its MIME list is the gate `POST /files` enforces rather than
# a description of what the server produced.
ATTENDANCE_IMPORT = registry.register(
    "attendance.import",
    "A historical attendance register being migrated in during onboarding (§9).",
    mime_types={
        "text/csv",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
    max_size_bytes=10 * MEGABYTE,
    # Read by the import only; nothing serves it back.
    module_gated=True,
)
