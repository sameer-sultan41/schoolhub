"""The result a finished import job shows: counts, and what needs the clerk's attention."""

from __future__ import annotations

from collections.abc import Iterable
from itertools import islice
from typing import Any

from apps.student_management.student_imports.plan import FilePlan
from apps.student_management.student_imports.rows import Issue

#: Every progress poll returns the whole result, so each list is cut; the totals are not.
MAX_LISTED = 500


def _listed(issues: Iterable[Issue]) -> list[dict[str, str]]:
    return [issue._asdict() for issue in islice(issues, MAX_LISTED)]


def check_report(plan: FilePlan) -> dict[str, Any]:
    """``succeeded`` is the rows ready to import. ``failed`` counts rows, ``errors`` cells."""
    guardians = {id(link.guardian): link.guardian for row in plan.ready for link in row.guardians}
    known = sum(guardian.guardian_id is not None for guardian in guardians.values())
    return {
        "check_only": True,
        "total": plan.total,
        "succeeded": len(plan.ready),
        "failed": plan.refused_rows,
        "skipped": len(plan.skipped),
        "guardians_created": len(guardians) - known,
        "guardians_linked": known,
        "errors": _listed(plan.issues),
        "errors_total": len(plan.issues),
        "notes": _listed(plan.notes),
        "notes_total": len(plan.notes),
        "skipped_rows": _listed(plan.skipped),
    }
