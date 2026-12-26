"""Who rides one run of a route on a day: the driver's list (transport.md §13)."""

from __future__ import annotations

import datetime
from dataclasses import asdict, dataclass
from typing import TYPE_CHECKING, TypedDict

from django.db.models import OuterRef, Subquery

from apps.student_management.models import EmergencyContact, StudentEnrollment
from apps.transport.assignments.riders import riding_on
from apps.transport.models import Route, RouteStop, StudentTransportAssignment, TripShift
from apps.transport.routes.services import assert_runs
from core.documents import html, render_pdf

if TYPE_CHECKING:  # a development dependency
    from django_stubs_ext import WithAnnotations

MANIFEST_COLUMNS = {
    "student_name": "Student",
    "class_name": "Class",
    "section_name": "Section",
    "stop_name": "Stop",
    "time": "Time",
    "emergency_phone": "Emergency phone",
}

_CSS = """
  @page { size: A4; margin: 15mm; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 10pt; }
  h1 { font-size: 15pt; margin: 0 0 2mm; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 1.5mm; border-bottom: 1px solid #999; }
"""


@dataclass(frozen=True)
class ManifestRow:
    """Only what the crew needs: no fees and no medical notes."""

    student_name: str
    class_name: str | None
    section_name: str | None
    stop_name: str
    time: datetime.time | None
    emergency_phone: str | None


class _RiderDetails(TypedDict):
    class_name: str | None
    section_name: str | None
    emergency_phone: str | None


def _rides(
    route: Route, on: datetime.date
) -> list[WithAnnotations[StudentTransportAssignment, _RiderDetails]]:
    enrollment = StudentEnrollment.objects.alive().filter(
        student_id=OuterRef("student_id"), academic_session_id=OuterRef("academic_session_id")
    )
    contact = (
        EmergencyContact.objects.alive()
        .filter(student_id=OuterRef("student_id"))
        .order_by("priority", "created_at")
    )
    return list(
        riding_on(StudentTransportAssignment.objects.filter(route=route), on=on)
        .select_related("student", "pickup_stop", "drop_stop")
        .annotate(
            class_name=Subquery(enrollment.values("school_class__name")[:1]),
            section_name=Subquery(enrollment.values("section__name")[:1]),
            emergency_phone=Subquery(contact.values("phone")[:1]),
        )
    )


def manifest_rows(*, route: Route, shift: TripShift, on: datetime.date) -> list[ManifestRow]:
    """The riders in the order the bus reaches their stops. One query.

    An afternoon run may drop in reverse, so it follows the drop times once every stop has one.
    """
    assert_runs(route, shift)
    rides = _rides(route, on)
    afternoon = shift == TripShift.AFTERNOON

    def stop_of(ride: StudentTransportAssignment) -> RouteStop:
        return (ride.drop_stop or ride.pickup_stop) if afternoon else ride.pickup_stop

    by_time = afternoon and all(stop_of(ride).drop_time is not None for ride in rides)

    def order(ride: StudentTransportAssignment) -> tuple:
        stop = stop_of(ride)
        student = ride.student
        return (
            stop.drop_time if by_time else stop.sequence,
            stop.sequence,
            student.first_name,
            student.last_name,
            str(ride.pk),
        )

    return [
        ManifestRow(
            student_name=f"{ride.student.first_name} {ride.student.last_name}".strip(),
            class_name=ride.class_name,
            section_name=ride.section_name,
            stop_name=stop_of(ride).name,
            time=stop_of(ride).drop_time if afternoon else stop_of(ride).pickup_time,
            emergency_phone=ride.emergency_phone,
        )
        for ride in sorted(rides, key=order)
    ]


def render_manifest(
    rows: list[ManifestRow],
    *,
    route: Route,
    shift: TripShift,
    on: datetime.date,
    school_name: str,
) -> bytes:
    table = html.html_table(
        [{MANIFEST_COLUMNS[field]: value for field, value in asdict(row).items()} for row in rows]
    )
    title = f"{route.name}: {shift.label.lower()}, {on.isoformat()}"
    return render_pdf(
        "<!doctype html><html><head><meta charset='utf-8'>"
        f"<title>{html.text(title)}</title><style>{_CSS}</style></head><body>"
        f"<p>{html.text(school_name)}</p><h1>{html.text(title)}</h1>"
        f"<p>{len(rows)} riders</p>{table}</body></html>"
    )
