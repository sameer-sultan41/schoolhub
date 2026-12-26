"""Client-uploadable file purposes owned by this module (core/files/purposes.py)."""

from core.files.purposes import MEGABYTE, registry

IMAGE_MIME_TYPES = {"image/jpeg", "image/png"}
DOCUMENT_MIME_TYPES = {"image/jpeg", "image/png", "application/pdf"}

STUDENT_PHOTO = registry.register(
    "student.photo",
    "Student profile photograph, also printed on ID cards.",
    mime_types=IMAGE_MIME_TYPES,
    max_size_bytes=5 * MEGABYTE,
    # Shown through the record's own `photo_url`.
    module_gated=True,
)

STUDENT_DOCUMENT = registry.register(
    "student.document",
    "A student document (birth certificate, transfer certificate, medical note).",
    mime_types=DOCUMENT_MIME_TYPES,
    max_size_bytes=10 * MEGABYTE,
    # Signed only by `/student-documents/{id}:download` (ADR-0021).
    module_gated=True,
)

GUARDIAN_PHOTO = registry.register(
    "guardian.photo",
    "Guardian photograph, shown on the guardian record and gate passes.",
    mime_types=IMAGE_MIME_TYPES,
    max_size_bytes=5 * MEGABYTE,
    # Shown through the record's own `photo_url`.
    module_gated=True,
)

# Written by the export and ID-card jobs, never client-uploaded.
STUDENT_EXPORT = registry.register(
    "student.export",
    "A generated CSV of the school's students.",
    mime_types={"text/csv"},
    max_size_bytes=50 * MEGABYTE,
    # Signed only by `/student-exports/{job_id}:download`, for the requester.
    module_gated=True,
)

ID_CARD_BATCH = registry.register(
    "student.id-card-batch",
    "A generated PDF of student ID cards.",
    mime_types={"application/pdf"},
    max_size_bytes=50 * MEGABYTE,
    # Signed only by `/id-card-batches/{job_id}:download`, for the requester.
    module_gated=True,
)
