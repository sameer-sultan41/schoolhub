"""AI-HRL-03: a plain-language summary of one HR report (hr-leave.md §14).

Registered with the gateway (``core.ai``) when the app loads. This module owns what the
feature may send to the provider (ai-governance.md §1.1-§1.2):

- ``CONTEXT_ALLOWLIST`` names, per report kind, every fact key and table column that may
  enter a prompt: counts and day totals only. A column added to a report later stays out
  of the prompt until someone adds it here, in review.
- No name, employee number, reason, approver, leave type, attachment, request or user id
  is ever allowlisted. A staff member appears as ``Staff-N``; the gateway restores the
  name after the answer is validated, and the map never leaves the backend.
- Department names are school-typed text, so they are allowed but fenced inside
  ``<report_data>`` as untrusted (§3.4), with angle brackets and line breaks neutralised.
- ``staff-history`` is refused outright: it is one person's file.

Every figure reaches the model as a named fact, and the model must cite it as
``{{fact:key}}`` (``core.ai.grounding``), so no number in a summary is the model's own.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
from typing import TYPE_CHECKING, Any

from apps.attendance.models import LeaveStatus
from apps.attendance.services import (
    STAFF_EXCEPTION_EARLY_DEPARTURE,
    STAFF_EXCEPTION_LATE,
    STAFF_EXCEPTION_UNINFORMED_ABSENCE,
)
from apps.hr_leave.features import SUMMARY_FEATURE
from apps.hr_leave.reports import builders
from core.ai import grounding
from core.ai.context import (
    SummaryContext,
    SummaryFacts,
    downsample,
    input_digest,
    report_context,
)
from core.ai.evals import EvalCase, EvalSuite, eval_suites
from core.ai.features import GATEWAY_FLAG
from core.ai.redaction import Pseudonymizer
from core.ai.registry import AIFeature, registry
from core.tenancy.features import is_feature_enabled

if TYPE_CHECKING:
    import datetime

#: The gateway's feature key, and the tenant flag that turns it on (`features.py`).
FEATURE_KEY = "hr.report-summary"
FEATURE_FLAG = SUMMARY_FEATURE
PROMPT_VERSION = "hr.report-summary@1"
PROMPT_PATH = Path(__file__).parent / "prompts" / "report_summary_v1.txt"

#: Kinds no summary is offered for. A staff history is one person's file.
REFUSED_KINDS = frozenset({builders.STAFF_HISTORY})

#: Facts every kind carries.
_COMMON = frozenset({"period_start", "period_end", "row_count", "rows_shown", "staff_count"})

#: Every fact key and table column each kind may put in a prompt (ai-governance.md §1.1).
CONTEXT_ALLOWLIST: dict[str, frozenset[str]] = {
    builders.LEAVE_BALANCE: _COMMON
    | {
        "balance_count",
        "total_entitled_days",
        "total_carried_forward_days",
        "total_used_days",
        "total_pending_days",
        "total_available_days",
        "overdrawn_count",
        "staff",
        "department",
        "entitled_days",
        "used_days",
        "pending_days",
        "available_days",
    },
    builders.LEAVE_REGISTER: _COMMON
    | {
        "request_count",
        "requested_days",
        "approved_count",
        "approved_days",
        "pending_count",
        "rejected_count",
        "cancelled_count",
        "staff",
        "department",
    },
    builders.ABSENCE_CALENDAR: _COMMON | {"total_days_out", "staff", "department", "days_out"},
    builders.ATTENDANCE_EXCEPTIONS: _COMMON
    | {
        "exception_count",
        "late_count",
        "early_departure_count",
        "uninformed_absence_count",
        "total_late_minutes",
        "staff",
        "department",
    },
    builders.LOP: _COMMON | {"total_unpaid_days", "staff", "unpaid_days"},
}

#: Table columns that are labels (shown as text), not figures (cited as facts).
LABEL_COLUMNS = frozenset({"staff", "department"})

#: The column a kind's per-person table is cut by when it is over `MAX_TABLE_ROWS`.
_SIZE_KEYS = {
    builders.LEAVE_BALANCE: "used_days",
    builders.LEAVE_REGISTER: "approved_days",
    builders.ABSENCE_CALENDAR: "days_out",
    builders.ATTENDANCE_EXCEPTIONS: "exception_count",
    builders.LOP: "unpaid_days",
}

ZERO = Decimal(0)

#: What a kind's figures mean, where the column names alone would mislead.
_NOTES = {
    builders.LEAVE_BALANCE: (
        "Every balance figure, per person and in total, is a sum across all leave types "
        "and all leave years that overlap the period."
    ),
    builders.LEAVE_REGISTER: (
        "requested_days counts every request in any status; approved_days and each "
        "person's figure count approved leave only."
    ),
}


def _days(value: Decimal | int | None) -> str:
    return f"{Decimal(value or 0):.1f}"


def _staff(names: Pseudonymizer, row: dict[str, Any]) -> str:
    """The person's alias. Name and number together, so two people of one name stay two."""
    name = row.get("staff_name") or row.get("full_name") or ""
    return names.alias("Staff", f"{name} ({row['employee_number']})")


def _department(row: dict[str, Any]) -> str:
    return row.get("department_name") or "no department"


def summary_facts(
    kind: str,
    rows: Iterable[dict[str, Any]],
    *,
    start_date: datetime.date,
    end_date: datetime.date,
) -> SummaryFacts:
    """A report's rows as allowlisted facts and a per-person table. Pure: no database.

    Facts span every row; the table has one line per person, cut to `MAX_TABLE_ROWS`.
    """
    rows = list(rows)
    names = Pseudonymizer()
    facts = {"period_start": start_date.isoformat(), "period_end": end_date.isoformat()}
    people: dict[str, dict[str, Any]] = {}
    totals: dict[str, Decimal] = defaultdict(Decimal)

    def person(row: dict[str, Any], **figures: Decimal) -> None:
        alias = _staff(names, row)
        # A LOP row carries no department (`lop.services.LopRow`).
        label = {"staff": alias}
        if kind != builders.LOP:
            label["department"] = _department(row)
        line = people.setdefault(alias, label)
        for key, value in figures.items():
            line[key] = line.get(key, ZERO) + value

    if kind == builders.LEAVE_BALANCE:
        for row in rows:
            fields = ("entitled_days", "used_days", "pending_days", "available_days")
            person(row, **{key: Decimal(row[key]) for key in fields})
            for key in (*fields, "carried_forward_days"):
                totals[key] += Decimal(row[key])
            totals["overdrawn"] += 1 if row["overdrawn"] else 0
        facts |= {
            "balance_count": str(len(rows)),
            "total_entitled_days": _days(totals["entitled_days"]),
            "total_carried_forward_days": _days(totals["carried_forward_days"]),
            "total_used_days": _days(totals["used_days"]),
            "total_pending_days": _days(totals["pending_days"]),
            "total_available_days": _days(totals["available_days"]),
            "overdrawn_count": str(int(totals["overdrawn"])),
        }
    elif kind == builders.LEAVE_REGISTER:
        counts: dict[str, int] = defaultdict(int)
        for row in rows:
            days = Decimal(row["days_count"])
            approved = row["status"] == LeaveStatus.APPROVED
            # People are ranked by leave actually granted, not by what they asked for.
            person(row, approved_days=days if approved else ZERO)
            counts[row["status"]] += 1
            totals["requested"] += days
            if approved:
                totals["approved"] += days
        facts |= {
            "request_count": str(len(rows)),
            "requested_days": _days(totals["requested"]),
            "approved_count": str(counts[LeaveStatus.APPROVED]),
            "approved_days": _days(totals["approved"]),
            "pending_count": str(counts[LeaveStatus.PENDING]),
            "rejected_count": str(counts[LeaveStatus.REJECTED]),
            "cancelled_count": str(counts[LeaveStatus.CANCELLED]),
        }
    elif kind == builders.ABSENCE_CALENDAR:
        for row in rows:
            person(row, days_out=Decimal(row["days_out"]))
            totals["days_out"] += Decimal(row["days_out"])
        facts["total_days_out"] = _days(totals["days_out"])
    elif kind == builders.ATTENDANCE_EXCEPTIONS:
        counts = defaultdict(int)
        for row in rows:
            counts[row["exception"]] += 1
            person(row, **{f"{row['exception']}_count": Decimal(1), "exception_count": Decimal(1)})
            if row["exception"] == STAFF_EXCEPTION_LATE:
                totals["late_minutes"] += Decimal(row["minutes"] or 0)
        facts |= {
            "exception_count": str(len(rows)),
            "late_count": str(counts[STAFF_EXCEPTION_LATE]),
            "early_departure_count": str(counts[STAFF_EXCEPTION_EARLY_DEPARTURE]),
            "uninformed_absence_count": str(counts[STAFF_EXCEPTION_UNINFORMED_ABSENCE]),
            "total_late_minutes": str(int(totals["late_minutes"])),
        }
    elif kind == builders.LOP:
        for row in rows:
            person(row, unpaid_days=Decimal(row["unpaid_days"]))
            totals["unpaid"] += Decimal(row["unpaid_days"])
        facts["total_unpaid_days"] = _days(totals["unpaid"])
    else:
        raise ValueError(f"No summary for HR report kind {kind!r}")

    size_key = _SIZE_KEYS[kind]
    lines = sorted(people.values(), key=lambda line: line.get(size_key, ZERO), reverse=True)
    table = [
        {key: value if key in LABEL_COLUMNS else _figure(key, value) for key, value in line.items()}
        for line in lines
    ]
    shown = downsample(table, size_key=size_key)
    facts |= {
        "row_count": str(len(rows)),
        "rows_shown": str(len(shown)),
        "staff_count": str(len(people)),
    }
    return SummaryFacts(
        facts=facts,
        table=shown,
        input_ref=input_digest(kind, facts, shown),
        is_empty=not rows,
        pseudonymizer=names,
    )


def _figure(key: str, value: Decimal) -> str:
    """Counts as whole numbers, day totals to one decimal (half days)."""
    return str(int(value)) if key.endswith("_count") else _days(value)


def build_summary_context(*, kind: str, summary: SummaryFacts) -> SummaryContext:
    """The prompt and grounding for one report, keeping only what the allowlist names."""
    instruction = "Summarise this HR report for the school's HR staff and leadership."
    if kind in _NOTES:
        instruction = f"{instruction} {_NOTES[kind]}"
    return report_context(
        instruction=instruction,
        title=builders.TITLES[kind],
        summary=summary,
        allowed=CONTEXT_ALLOWLIST[kind],
        label_columns=LABEL_COLUMNS,
    )


@dataclass(frozen=True)
class ReportSummary:
    summary: str
    facts: dict[str, str]
    model: str
    prompt_version: str
    ai_request_id: Any
    budget_warning: bool


def is_enabled(tenant: Any) -> bool:
    """Whether both switches the gateway checks are on: `ai.gateway` and this feature's flag.

    Read inside the caller's tenant transaction, so a school with either off is refused
    before any report is built. The gateway still checks them and records the refusal."""
    return is_feature_enabled(GATEWAY_FLAG, tenant_id=tenant.pk) and is_feature_enabled(
        FEATURE_FLAG, tenant_id=tenant.pk
    )


def summarize(*, kind: str, summary: SummaryFacts, user: Any, tenant: Any) -> ReportSummary:
    """Ask the gateway for the summary. Call with **no transaction open**: the gateway calls
    the provider outside one and commits its audit row in its own (`core.ai.service`). An
    empty report records an `ok` row and calls nothing."""
    from core.ai.service import run_feature

    context = build_summary_context(kind=kind, summary=summary)
    run = run_feature(
        feature_key=FEATURE_KEY,
        user=user,
        tenant=tenant,
        user_prompt=context.user_prompt,
        input_ref=summary.input_ref,
        grounding=context.grounding,
        pseudonymizer=summary.pseudonymizer,
        empty_input=summary.is_empty,
    )
    return ReportSummary(
        summary=run.text,
        facts=context.grounding.facts,
        model=run.model,
        prompt_version=run.prompt_version,
        ai_request_id=run.request_id,
        budget_warning=run.budget_warning,
    )


registry.register(
    AIFeature(
        key=FEATURE_KEY,
        flag_key=FEATURE_FLAG,
        tier="fast",
        prompt_version=PROMPT_VERSION,
        system_prompt=PROMPT_PATH.read_text(encoding="utf-8"),
        max_output_tokens=600,
        validate_output=grounding.check,
    )
)


# --------------------------------------------------------------------- evals

EVALS_DIR = Path(__file__).parent / "tests" / "evals"


def build_eval_case(case: dict[str, Any]) -> EvalCase:
    """A golden case (JSON, no database) as the exact prompt the live feature would send."""
    names = Pseudonymizer()
    table = [dict(row) for row in case.get("table", [])]
    for row in table:
        # Golden cases name staff as people do; the alias is what is sent.
        if "staff" in row:
            row["staff"] = names.alias("Staff", row["staff"])
    summary = SummaryFacts(
        facts=dict(case["facts"]),
        table=table,
        input_ref=f"eval:{case['id']}",
        pseudonymizer=names,
    )
    context = build_summary_context(kind=case["kind"], summary=summary)
    return EvalCase(
        id=case["id"],
        user_prompt=context.user_prompt,
        grounding=context.grounding,
        forbidden=tuple(case.get("forbidden", [])),
        adversarial=bool(case.get("adversarial", False)),
    )


eval_suites.register(
    EvalSuite(
        feature_key=FEATURE_KEY,
        golden_path=EVALS_DIR / "report_summary_golden.json",
        baseline_path=EVALS_DIR / "baseline.json",
        build_case=build_eval_case,
    )
)
