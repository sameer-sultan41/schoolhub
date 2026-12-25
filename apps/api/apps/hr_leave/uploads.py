"""Client-uploadable file purposes owned by hr_leave (core/files/purposes.py)."""

from core.files.purposes import MEGABYTE, registry

# A staff member's own document (often a medical note), kept apart from attendance's
# `attendance.leave-attachment`: the student path accepts any staff upload of its purpose,
# so a shared purpose let a manager attach a staff file to a student request and read it.
STAFF_LEAVE_ATTACHMENT = registry.register(
    "hr.leave-attachment",
    "A document supporting a staff leave request, such as a medical note (hr-leave.md §6).",
    mime_types={"image/jpeg", "image/png", "application/pdf"},
    max_size_bytes=10 * MEGABYTE,
    # Signed only by `/staff-leave-requests/{id}/attachment:download`, never by `/files`.
    module_gated=True,
    portal_uploadable=False,
)

# A generated §13 HR report. Server-written by the export job, never client-uploaded.
REPORT_EXPORT = registry.register(
    "hr.report-export",
    "A generated §13 HR and leave report (CSV, XLSX or PDF).",
    mime_types={
        "text/csv",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/pdf",
    },
    max_size_bytes=50 * MEGABYTE,
    # Signed only by `/hr-report-exports/{job_id}:download`, for the requester.
    module_gated=True,
)
