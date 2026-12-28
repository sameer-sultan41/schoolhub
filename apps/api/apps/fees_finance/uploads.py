"""File purposes owned by this module (core/files/purposes.py).

Declared here rather than as bare strings in a task, exactly as permission keys
are declared in `permissions.py` — the structure `core/files/purposes.py` exists
to enforce after three purposes were used by a service and never registered, so
every upload 422'd. Callers reference the returned spec's `.key`, so declaring a
purpose and using one are the same symbol.

`SETTLEMENT_FILE` is genuinely client-uploaded, so its MIME list is the gate
`POST /files` enforces. `RECEIPT` and `VOUCHER` are server-generated —
`create_ready_file` writes them with the bytes already in hand — and registered
anyway, because that helper validates against this same registry and a purpose
invented inline in a Celery task is a purpose nobody can find.
"""

from core.files.purposes import MEGABYTE, registry

RECEIPT = registry.register(
    "fees.receipt",
    "A rendered fee receipt for one payment (§10).",
    mime_types={"application/pdf"},
    max_size_bytes=5 * MEGABYTE,
    module_gated=True,
)

VOUCHER = registry.register(
    "fees.voucher",
    "A rendered bank/wallet payment voucher for one invoice (§10).",
    mime_types={"application/pdf"},
    max_size_bytes=5 * MEGABYTE,
    module_gated=True,
)

# One file per run: every voucher of a billing period, a page each (ADR-0086).
VOUCHER_RUN = registry.register(
    "fees.voucher-run",
    "The printed bank vouchers of one billing period (§7.2).",
    mime_types={"application/pdf"},
    max_size_bytes=25 * MEGABYTE,
    module_gated=True,
)

REPORT_EXPORT = registry.register(
    "fees.report-export",
    "A generated financial report export (§13).",
    mime_types={
        "text/csv",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/pdf",
    },
    max_size_bytes=25 * MEGABYTE,
    module_gated=True,
)

SETTLEMENT_FILE = registry.register(
    "fees.settlement-file",
    "A provider settlement file being imported for reconciliation (§7.2).",
    mime_types={
        "text/csv",
        "application/csv",
        "text/plain",
        "application/vnd.ms-excel",
    },
    max_size_bytes=25 * MEGABYTE,
    module_gated=True,
)

# What a person attaches to an expense they enter by hand; `GET /expenses/{id}/receipt` serves it.
EXPENSE_RECEIPT = registry.register(
    "fees.expense-receipt",
    "The bill or receipt behind an expense entered by hand (§9).",
    mime_types={"application/pdf", "image/jpeg", "image/png", "image/webp"},
    max_size_bytes=10 * MEGABYTE,
    module_gated=True,
)

# Gated by ADR-0060 and its amendment; until then a manual expense could take one of these files
# as its receipt. For stored rows only: the form takes `EXPENSE_RECEIPT` and nothing else.
RECEIPT_PURPOSES_BEFORE_GATING = frozenset(
    {
        "attendance.import",
        "attendance.report-export",
        "exams.admit-card",
        "exams.exam-paper",
        "exams.marks-import",
        "exams.report-card",
        "exams.result-export",
        "fees.receipt",
        "fees.report-export",
        "fees.settlement-file",
        "fees.voucher",
        "guardian.photo",
        "hr.report-export",
        "staff.document",
        "staff.export",
        "staff.photo",
        "staff.qualification",
        "student.document",
        "student.export",
        "student.id-card-batch",
        "student.photo",
    }
)
