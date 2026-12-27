"""The result a finished import job shows: counts, and what needs the clerk's attention."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from apps.student_management.student_imports.plan import FilePlan
from apps.student_management.student_imports.rows import Issue

#: Every progress poll returns the whole result, so each list is cut; the totals are not.
MAX_LISTED = 500


def _listed(issues: Sequence[Issue]) -> list[dict[str, str]]:
    """In file order: a save adds the rows it refused itself after those the plan refused."""
    in_order = sorted(issues, key=lambda issue: int(issue.row))
    return [issue._asdict() for issue in in_order[:MAX_LISTED]]


def build_report(
    plan: FilePlan,
    *,
    check_only: bool,
    succeeded: int,
    guardians_created: int,
    guardians_linked: int,
    errors: Sequence[Issue],
    skipped: Sequence[Issue],
) -> dict[str, Any]:
    """``failed`` counts rows; ``errors`` has one entry per cell."""
    return {
        "check_only": check_only,
        "total": plan.total,
        "succeeded": succeeded,
        "failed": len({issue.row for issue in errors}),
        "skipped": len(skipped),
        "guardians_created": guardians_created,
        "guardians_linked": guardians_linked,
        "errors": _listed(errors),
        "errors_total": len(errors),
        "notes": _listed(plan.notes),
        "notes_total": len(plan.notes),
        "skipped_rows": _listed(skipped),
    }


def check_report(plan: FilePlan) -> dict[str, Any]:
    """What a save would do; ``succeeded`` is the rows ready to import."""
    guardians = {id(link.guardian): link.guardian for row in plan.ready for link in row.guardians}
    known = sum(guardian.guardian_id is not None for guardian in guardians.values())
    return build_report(
        plan,
        check_only=True,
        succeeded=len(plan.ready),
        guardians_created=len(guardians) - known,
        guardians_linked=known,
        errors=plan.issues,
        skipped=plan.skipped,
    )
