"""AI-HRL-01: staff leave and lateness anomalies for HR review (hr-leave.md §14, ADR-0044).

Three deterministic rules over a trailing window, no model call. Advisory only: nothing here
writes, and no other code path reads the result. Every threshold is a named default that
`tenant_settings.hr.anomaly_rules` may override; a malformed override falls back to the
default, as every `hr_settings` read does.

- `adjacent_weekend_sick`: at least 3 sick days next to a weekend, making up at least 60% of
  the person's sick days. Sick types are `anomaly_rules.sick_leave_type_ids`, never guessed.
- `pre_holiday_cluster`: at least 2 leave starts within 1 working day before a holiday.
- `lateness_outlier`: a person's mean `late_minutes` above their department's mean plus 2
  standard deviations, with at least 10 late marks. The department figures are the other
  members' late marks, so one heavy latecomer cannot raise the bar they are measured against.
  Staff with no department, or with fewer than 3 colleagues with late marks, are not compared,
  and the evidence never carries the colleagues' figures.

Leave counts only once approved. The caller binds the tenant.
"""

from __future__ import annotations

import datetime
import statistics
import uuid
from collections import defaultdict
from dataclasses import dataclass

from django.db import models

from apps.attendance.models import (
    LeaveRequest,
    LeaveStatus,
    LeaveType,
    RequesterType,
    StaffAttendance,
)
from apps.hr_leave.leave_types.services import STAFF_APPLIES_TO
from apps.hr_leave.settings import services as hr
from apps.hr_leave.settings.services import bounded_float, bounded_int, hr_settings
from apps.school_organization import calendar
from apps.staff_management.models import Staff

DEFAULT_WINDOW_DAYS = 180

SICK_TYPES_KEY = "sick_leave_type_ids"
WEEKEND_MIN_DAYS_KEY = "adjacent_weekend_min_days"
WEEKEND_MIN_SHARE_KEY = "adjacent_weekend_min_share"
PRE_HOLIDAY_MIN_STARTS_KEY = "pre_holiday_min_starts"
PRE_HOLIDAY_WORKING_DAYS_KEY = "pre_holiday_working_days"
LATENESS_MIN_MARKS_KEY = "lateness_min_marks"
LATENESS_SD_KEY = "lateness_sd_multiplier"
LATENESS_MIN_PEERS_KEY = "lateness_min_peers"

DEFAULT_WEEKEND_MIN_DAYS = 3
DEFAULT_WEEKEND_MIN_SHARE = 0.6
DEFAULT_PRE_HOLIDAY_MIN_STARTS = 2
DEFAULT_PRE_HOLIDAY_WORKING_DAYS = 1
DEFAULT_LATENESS_MIN_MARKS = 10
DEFAULT_LATENESS_SD = 2.0
# A standard deviation needs two values: fewer peer marks than this and no comparison is made.
LATENESS_MIN_PEER_MARKS = hr.LATENESS_MIN_MARKS_MIN
# Colleagues with late marks a person is compared with. With too few, the "department norm" is
# one or two colleagues' own lateness, and the comparison would disclose it.
DEFAULT_LATENESS_MIN_PEERS = 3

SICK_TYPES_UNSET = (
    "No sick leave types are set (anomaly_rules.sick_leave_type_ids), so this rule is off."
)
SICK_TYPES_INVALID = (
    "anomaly_rules.sick_leave_type_ids no longer names only this school's staff leave types "
    "(one was deleted or is not a staff type), so this rule is off. Set them again."
)


class AnomalyRule(models.TextChoices):
    ADJACENT_WEEKEND_SICK = "adjacent_weekend_sick", "Sick days next to weekends"
    PRE_HOLIDAY_CLUSTER = "pre_holiday_cluster", "Leave starting just before holidays"
    LATENESS_OUTLIER = "lateness_outlier", "Lateness far above the department's"


@dataclass(frozen=True)
class Anomaly:
    staff_id: uuid.UUID
    rule: str
    evidence: dict


@dataclass(frozen=True)
class AnomalyConfig:
    """The rules' effective thresholds, defaults applied."""

    sick_type_ids: frozenset[uuid.UUID] = frozenset()
    sick_types_reason: str | None = SICK_TYPES_UNSET
    weekend_min_days: int = DEFAULT_WEEKEND_MIN_DAYS
    weekend_min_share: float = DEFAULT_WEEKEND_MIN_SHARE
    pre_holiday_min_starts: int = DEFAULT_PRE_HOLIDAY_MIN_STARTS
    pre_holiday_working_days: int = DEFAULT_PRE_HOLIDAY_WORKING_DAYS
    lateness_min_marks: int = DEFAULT_LATENESS_MIN_MARKS
    lateness_sd: float = DEFAULT_LATENESS_SD
    lateness_min_peers: int = DEFAULT_LATENESS_MIN_PEERS

    @property
    def weekend_rule_on(self) -> bool:
        return bool(self.sick_type_ids)

    def rule_states(self) -> list[dict]:
        """Each rule, whether it ran, and why not: the response says when a rule is off."""
        return [
            {
                "rule": AnomalyRule.ADJACENT_WEEKEND_SICK.value,
                "enabled": self.weekend_rule_on,
                "reason": None if self.weekend_rule_on else self.sick_types_reason,
            },
            {"rule": AnomalyRule.PRE_HOLIDAY_CLUSTER.value, "enabled": True, "reason": None},
            {"rule": AnomalyRule.LATENESS_OUTLIER.value, "enabled": True, "reason": None},
        ]


def sick_type_ids(raw: object) -> tuple[frozenset[uuid.UUID], str | None]:
    """The configured sick types and, when there are none, why.

    None when unset or empty; none, as invalid, when the stored value is not a list of UUID
    strings of this school's alive staff (or both) leave types. `/hr-settings` validates on
    write only, so a type deleted since, or a hand-edited value, switches the rule off rather
    than guessing.
    """
    if raw is None or raw == []:
        return frozenset(), SICK_TYPES_UNSET
    if not isinstance(raw, list) or not all(isinstance(ref, str) for ref in raw):
        return frozenset(), SICK_TYPES_INVALID
    try:
        ids = {uuid.UUID(ref) for ref in raw}
    except ValueError:
        return frozenset(), SICK_TYPES_INVALID
    found = set(
        LeaveType.objects.alive()
        .filter(pk__in=ids, applies_to__in=STAFF_APPLIES_TO)
        .values_list("pk", flat=True)
    )
    if found != ids:
        return frozenset(), SICK_TYPES_INVALID
    return frozenset(ids), None


def anomaly_config(rules: dict | None = None) -> AnomalyConfig:
    """The effective config of ``rules`` (default: the school's `anomaly_rules`)."""
    rules = hr_settings().anomaly_rules if rules is None else rules

    def pick(parsed, default):
        return default if parsed is None else parsed

    sick, sick_reason = sick_type_ids(rules.get(SICK_TYPES_KEY))
    return AnomalyConfig(
        sick_type_ids=sick,
        sick_types_reason=sick_reason,
        weekend_min_days=pick(
            bounded_int(rules.get(WEEKEND_MIN_DAYS_KEY), low=hr.WEEKEND_MIN_DAYS_MIN),
            DEFAULT_WEEKEND_MIN_DAYS,
        ),
        weekend_min_share=pick(
            bounded_float(
                rules.get(WEEKEND_MIN_SHARE_KEY),
                low=hr.WEEKEND_MIN_SHARE_MIN,
                high=hr.WEEKEND_MIN_SHARE_MAX,
            ),
            DEFAULT_WEEKEND_MIN_SHARE,
        ),
        pre_holiday_min_starts=pick(
            bounded_int(rules.get(PRE_HOLIDAY_MIN_STARTS_KEY), low=hr.PRE_HOLIDAY_MIN_STARTS_MIN),
            DEFAULT_PRE_HOLIDAY_MIN_STARTS,
        ),
        pre_holiday_working_days=pick(
            bounded_int(
                rules.get(PRE_HOLIDAY_WORKING_DAYS_KEY),
                low=hr.PRE_HOLIDAY_WORKING_DAYS_MIN,
                high=hr.PRE_HOLIDAY_WORKING_DAYS_MAX,
            ),
            DEFAULT_PRE_HOLIDAY_WORKING_DAYS,
        ),
        lateness_min_marks=pick(
            bounded_int(rules.get(LATENESS_MIN_MARKS_KEY), low=hr.LATENESS_MIN_MARKS_MIN),
            DEFAULT_LATENESS_MIN_MARKS,
        ),
        lateness_sd=pick(
            bounded_float(
                rules.get(LATENESS_SD_KEY), low=hr.LATENESS_SD_MIN, high=hr.LATENESS_SD_MAX
            ),
            DEFAULT_LATENESS_SD,
        ),
        lateness_min_peers=pick(
            bounded_int(rules.get(LATENESS_MIN_PEERS_KEY), low=hr.LATENESS_MIN_PEERS_MIN),
            DEFAULT_LATENESS_MIN_PEERS,
        ),
    )


def detect(
    *,
    as_of: datetime.date,
    window_days: int = DEFAULT_WINDOW_DAYS,
    config: AnomalyConfig | None = None,
) -> list[Anomaly]:
    """Every anomaly in the window ending on ``as_of``, for every staff member of the school.

    The caller narrows the result to the staff it may show. A fixed number of queries.
    """
    config = config or anomaly_config()
    start = as_of - datetime.timedelta(days=window_days - 1)
    approved = list(
        LeaveRequest.objects.alive()
        .filter(
            requester_type=RequesterType.STAFF,
            status=LeaveStatus.APPROVED,
            start_date__lte=as_of,
            end_date__gte=start,
        )
        .values("staff_id", "staff__campus_id", "leave_type_id", "start_date", "end_date")
    )
    # One settings read answers every (day, campus) pair: the window, a day either side, and
    # far enough past `as_of` to find the holiday after a late start.
    lookahead = 7 * (config.pre_holiday_working_days + 1)
    days = [start + datetime.timedelta(days=n) for n in range(-1, window_days + lookahead)]
    campuses = {row["staff__campus_id"] for row in approved}
    day_map = calendar.working_day_map((day, campus) for campus in campuses for day in days)
    week = calendar.working_days()

    anomalies: list[Anomaly] = []
    if config.weekend_rule_on:
        anomalies += _adjacent_weekend_sick(approved, config, start, as_of, day_map, week)
    anomalies += _pre_holiday_cluster(approved, config, start, day_map)
    anomalies += _lateness_outliers(config, start, as_of)
    return anomalies


def _adjacent_weekend_sick(approved, config, start, as_of, day_map, week) -> list[Anomaly]:
    sick_days: dict[uuid.UUID, set[datetime.date]] = defaultdict(set)
    for row in approved:
        if row["leave_type_id"] not in config.sick_type_ids:
            continue
        campus = row["staff__campus_id"]
        day = max(row["start_date"], start)
        while day <= min(row["end_date"], as_of):
            if day_map[(day, campus)][0]:
                sick_days[row["staff_id"]].add(day)
            day += datetime.timedelta(days=1)

    def next_to_weekend(day: datetime.date) -> bool:
        one = datetime.timedelta(days=1)
        return (day - one).weekday() not in week or (day + one).weekday() not in week

    found = []
    for staff_id, dates in sick_days.items():
        adjacent = sorted(day for day in dates if next_to_weekend(day))
        share = len(adjacent) / len(dates)
        if len(adjacent) >= config.weekend_min_days and share >= config.weekend_min_share:
            found.append(
                Anomaly(
                    staff_id,
                    AnomalyRule.ADJACENT_WEEKEND_SICK.value,
                    {
                        "sick_days": len(dates),
                        "adjacent_days": len(adjacent),
                        "share": round(share, 2),
                        "dates": [day.isoformat() for day in adjacent],
                    },
                )
            )
    return found


def _holiday_after(start_day, campus, day_map, working_days_allowed) -> str | None:
    """The holiday a leave starting on ``start_day`` runs into, when at most
    ``working_days_allowed`` working days (the start included) come before it."""
    working = 0
    day = start_day
    while True:
        is_working, holiday = day_map.get((day, campus), (True, None))
        if holiday is not None:
            return holiday if day != start_day else None
        if is_working:
            working += 1
            if working > working_days_allowed:
                return None
        day += datetime.timedelta(days=1)
        if (day, campus) not in day_map:
            return None


def _pre_holiday_cluster(approved, config, start, day_map) -> list[Anomaly]:
    starts: dict[uuid.UUID, list[dict]] = defaultdict(list)
    for row in approved:
        if row["start_date"] < start:
            continue
        holiday = _holiday_after(
            row["start_date"], row["staff__campus_id"], day_map, config.pre_holiday_working_days
        )
        if holiday is not None:
            starts[row["staff_id"]].append(
                {"start_date": row["start_date"].isoformat(), "holiday": holiday}
            )
    return [
        Anomaly(
            staff_id,
            AnomalyRule.PRE_HOLIDAY_CLUSTER.value,
            {"starts": len(rows), "leave": sorted(rows, key=lambda r: r["start_date"])},
        )
        for staff_id, rows in starts.items()
        if len(rows) >= config.pre_holiday_min_starts
    ]


def _lateness_outliers(config, start, as_of) -> list[Anomaly]:
    marks: dict[uuid.UUID, list[int]] = defaultdict(list)
    for staff_id, minutes in (
        StaffAttendance.objects.alive()
        .filter(attendance_date__range=(start, as_of), late_minutes__gt=0)
        .values_list("staff_id", "late_minutes")
    ):
        marks[staff_id].append(minutes)
    departments = dict(
        Staff.objects.alive()
        .filter(pk__in=marks, department_id__isnull=False)
        .values_list("pk", "department_id")
    )
    by_department: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    for staff_id, department_id in departments.items():
        by_department[department_id].append(staff_id)

    found = []
    for department_id, members in by_department.items():
        for staff_id in members:
            own = marks[staff_id]
            if len(own) < config.lateness_min_marks:
                continue
            others = [other for other in members if other != staff_id]
            peers = [minutes for other in others for minutes in marks[other]]
            if len(others) < config.lateness_min_peers or len(peers) < LATENESS_MIN_PEER_MARKS:
                continue
            peer_mean = statistics.fmean(peers)
            peer_sd = statistics.stdev(peers)
            own_mean = statistics.fmean(own)
            if own_mean > peer_mean + config.lateness_sd * peer_sd:
                found.append(
                    Anomaly(
                        staff_id,
                        AnomalyRule.LATENESS_OUTLIER.value,
                        # The peers' figures stay out: a campus-scoped reader would learn
                        # colleagues' lateness from them, possibly on other campuses.
                        {
                            "late_marks": len(own),
                            "mean_late_minutes": round(own_mean, 1),
                            "department_id": str(department_id),
                            "above_department_norm": True,
                        },
                    )
                )
    return found
