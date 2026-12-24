"""The HR settings slice: `tenant_settings.hr` keys that hr_leave owns (hr-leave.md §19).

Every threshold hr_leave applies is read from here with a named default (ADR-0014), never
written into a rule. Stored values are read defensively: a malformed key falls back to its
default rather than failing a leave request.

The slice shares the `hr` column with staff-management's own keys (`employee_number_pattern`,
`staff_document_types`), so the writer merges only the keys it owns, under the row lock.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field

from django.db import models
from rest_framework.exceptions import PermissionDenied

from apps.attendance.models import LeaveBalance
from apps.school_organization.tenant_settings import lock_settings_row
from core.api.exceptions import DomainRuleViolation
from core.tenancy.models import TenantSettings

BASIS_SESSION = "session"
BASIS_FISCAL = "fiscal"
LEAVE_YEAR_BASES = (BASIS_SESSION, BASIS_FISCAL)


class StepKind(models.TextChoices):
    """The kinds of approval step (hr-leave.md §7, decision 2)."""

    REPORTS_TO = "reports_to", "The subject's manager"
    ROLE = "role", "A holder of a role"
    ANY = "any", "Any holder of the approve key"


STEP_REPORTS_TO = StepKind.REPORTS_TO.value
STEP_ROLE = StepKind.ROLE.value
STEP_ANY = StepKind.ANY.value
STEP_KINDS = tuple(StepKind.values)

LEAVE_YEAR_NEEDS_SCHOOL_KEY = (
    "Changing the leave year needs the school settings permission (school.settings.update)."
)
LEAVE_YEAR_LOCKED = (
    "The leave year rule is fixed once leave balances exist. Contact support to change it."
)

DEFAULT_LEAVE_YEAR_BASIS = BASIS_SESSION
DEFAULT_FISCAL_START_MONTH = 7
DEFAULT_ESCALATION_DAYS = 3
DEFAULT_COVERAGE_MIN_RATIO = 0.7
# The chain a policy without one falls back to when the school sets no default: any holder
# of `hr.leave-request.approve`.
DEFAULT_CHAIN: tuple[dict, ...] = ({"kind": STEP_ANY},)
MIN_CHAIN_STEPS = 1
MAX_CHAIN_STEPS = 5

# AI-HRL-01's threshold bounds (`anomaly_rules`), declared once: the PATCH serializer refuses
# a value outside them, and `analytics.anomalies.anomaly_config` reads one as the default.
WEEKEND_MIN_DAYS_MIN = 1
WEEKEND_MIN_SHARE_MIN = 0.01
WEEKEND_MIN_SHARE_MAX = 1.0
PRE_HOLIDAY_MIN_STARTS_MIN = 1
PRE_HOLIDAY_WORKING_DAYS_MIN = 1
PRE_HOLIDAY_WORKING_DAYS_MAX = 5
# A standard deviation needs two values; fewer late marks than this compare nothing.
LATENESS_MIN_MARKS_MIN = 2
# Beyond 10 standard deviations no real lateness pattern is ever flagged: the rule is off.
LATENESS_SD_MIN = 0.1
LATENESS_SD_MAX = 10.0
LATENESS_MIN_PEERS_MIN = 2

LEAVE_YEAR_KEY = "leave_year"
CHAIN_KEY = "default_leave_approval_chain"
ESCALATION_KEY = "escalation_days"
COVERAGE_KEY = "coverage_min_ratio"
ANOMALY_KEY = "anomaly_rules"


@dataclass(frozen=True)
class HrSettings:
    leave_year_basis: str = DEFAULT_LEAVE_YEAR_BASIS
    leave_year_start_month: int = DEFAULT_FISCAL_START_MONTH
    default_chain: tuple[dict, ...] = DEFAULT_CHAIN
    escalation_days: int = DEFAULT_ESCALATION_DAYS
    coverage_min_ratio: float = DEFAULT_COVERAGE_MIN_RATIO
    anomaly_rules: dict = field(default_factory=dict)


def bounded_int(value: object, *, low: int, high: int | None = None) -> int | None:
    """``value`` when it is an int (never a bool) within the bounds, else None."""
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    if value < low or (high is not None and value > high):
        return None
    return value


def bounded_float(value: object, *, low: float, high: float) -> float | None:
    """``value`` as a float when it is a number (never a bool) within the bounds, else None."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return float(value) if low <= value <= high else None


def ratio_or_none(value: object) -> float | None:
    """``value`` as a float when it is a number above 0 and at most 1, else None."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return float(value) if 0 < value <= 1 else None


def _valid_step(step: object) -> bool:
    if not isinstance(step, dict) or step.get("kind") not in STEP_KINDS:
        return False
    return (step["kind"] == STEP_ROLE) == bool(step.get("role_id"))


def _valid_chain(chain: object) -> tuple[dict, ...] | None:
    if not isinstance(chain, list) or not MIN_CHAIN_STEPS <= len(chain) <= MAX_CHAIN_STEPS:
        return None
    return tuple(chain) if all(_valid_step(step) for step in chain) else None


def hr_settings_from(hr: dict) -> HrSettings:
    """The effective settings of an `hr` JSON dict, defaults applied."""
    stored_year = hr.get(LEAVE_YEAR_KEY)
    leave_year = stored_year if isinstance(stored_year, dict) else {}
    basis = leave_year.get("basis")
    start_month = bounded_int(leave_year.get("start_month"), low=1, high=12)
    chain = _valid_chain(hr.get(CHAIN_KEY))
    escalation = bounded_int(hr.get(ESCALATION_KEY), low=1)
    ratio = ratio_or_none(hr.get(COVERAGE_KEY))
    anomaly = hr.get(ANOMALY_KEY)
    return HrSettings(
        leave_year_basis=(
            basis
            if isinstance(basis, str) and basis in LEAVE_YEAR_BASES
            else DEFAULT_LEAVE_YEAR_BASIS
        ),
        leave_year_start_month=(DEFAULT_FISCAL_START_MONTH if start_month is None else start_month),
        default_chain=DEFAULT_CHAIN if chain is None else chain,
        escalation_days=DEFAULT_ESCALATION_DAYS if escalation is None else escalation,
        coverage_min_ratio=DEFAULT_COVERAGE_MIN_RATIO if ratio is None else ratio,
        anomaly_rules=dict(anomaly) if isinstance(anomaly, dict) else {},
    )


def hr_settings() -> HrSettings:
    """The bound tenant's effective HR settings. One query."""
    row = TenantSettings.objects.first()
    return hr_settings_from(row.hr if row is not None and isinstance(row.hr, dict) else {})


def settings_state(config: HrSettings) -> dict:
    """The effective settings, read the way they are enforced: what the audit records."""
    return {
        "leave_year": {
            "basis": config.leave_year_basis,
            "start_month": config.leave_year_start_month,
        },
        "default_leave_approval_chain": [dict(step) for step in config.default_chain],
        "escalation_days": config.escalation_days,
        "coverage_min_ratio": config.coverage_min_ratio,
        "anomaly_rules": config.anomaly_rules,
    }


def settings_payload(config: HrSettings, *, leave_year_locked: bool) -> dict:
    """The `/hr-settings` shape: `settings_state` plus the derived `leave_year_locked`."""
    return {**settings_state(config), "leave_year_locked": leave_year_locked}


def _leave_year_rule(config: HrSettings) -> tuple[str, int | None]:
    """What decides the leave year: the start month only counts on a fiscal basis."""
    if config.leave_year_basis == BASIS_FISCAL:
        return config.leave_year_basis, config.leave_year_start_month
    return config.leave_year_basis, None


def leave_year_rule_changes(before: dict, after: dict) -> bool:
    """Whether the effective leave year rule of ``after`` differs from ``before``'s.

    The one comparison the 403 (who may change it) and the 422 (whether it may change)
    share, so an unchanged value sent in a whole-object PATCH passes both.
    """
    return _leave_year_rule(hr_settings_from(before)) != _leave_year_rule(hr_settings_from(after))


def leave_year_locked() -> bool:
    """True once the school has any balance: the leave year rule is then fixed.

    The rule is set once, before the first balance opens. Balances are keyed by
    `period_start`, so a new rule would open a second balance per staff and type with the
    full quota, and the carries of the two periods would overwrite each other. A dated switch
    that takes effect from the next year start is deferred work. The caller binds the tenant.
    """
    return LeaveBalance.objects.alive().exists()


def update_hr_settings(
    *,
    tenant_id: uuid.UUID,
    changes: dict,
    actor_id: uuid.UUID,
    may_change_leave_year: bool,
) -> tuple[TenantSettings, dict, dict]:
    """Merge ``changes`` into the settings row's `hr` JSON; returns (row, before, after).

    Fetch-or-create under the row lock (`lock_settings_row`; provisioning may not have made
    the row yet). Only the changed keys are written, so sibling keys, including
    staff-management's, survive; the nested `leave_year` and `anomaly_rules` dicts are merged
    rather than replaced. A change to the effective leave year rule needs
    ``may_change_leave_year`` (the caller holds `school.settings.update`; else 403) and no
    balance yet (`leave_year_locked`; else 422). Both are decided on the locked row, after
    validation, so no body encoding can skip them. The caller holds the transaction.
    """
    locked = lock_settings_row(tenant_id=tenant_id, actor_id=actor_id)
    before = dict(locked.hr) if isinstance(locked.hr, dict) else {}
    after = dict(before)

    if LEAVE_YEAR_KEY in changes:
        stored = before.get(LEAVE_YEAR_KEY)
        after[LEAVE_YEAR_KEY] = {
            **(stored if isinstance(stored, dict) else {}),
            **changes[LEAVE_YEAR_KEY],
        }
    if CHAIN_KEY in changes:
        if changes[CHAIN_KEY] is None:
            after.pop(CHAIN_KEY, None)
        else:
            after[CHAIN_KEY] = changes[CHAIN_KEY]
    if ESCALATION_KEY in changes:
        after[ESCALATION_KEY] = changes[ESCALATION_KEY]
    if COVERAGE_KEY in changes:
        after[COVERAGE_KEY] = changes[COVERAGE_KEY]
    if ANOMALY_KEY in changes:
        stored = before.get(ANOMALY_KEY)
        after[ANOMALY_KEY] = {
            **(stored if isinstance(stored, dict) else {}),
            **changes[ANOMALY_KEY],
        }

    if leave_year_rule_changes(before, after):
        if not may_change_leave_year:
            raise PermissionDenied(LEAVE_YEAR_NEEDS_SCHOOL_KEY)
        if leave_year_locked():
            raise DomainRuleViolation({LEAVE_YEAR_KEY: LEAVE_YEAR_LOCKED})
    locked.hr = after
    locked.updated_by = actor_id
    locked.save(update_fields=["hr", "updated_by", "updated_at"])
    return locked, before, after
