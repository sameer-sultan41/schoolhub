"""Filter set for `/interviews` (module doc §16: `date`, `interviewer`).

`date` is a day in the school's timezone, not a UTC date: an interview at 23:30 in
Karachi is on that Karachi day.
"""

from __future__ import annotations

import datetime
from zoneinfo import ZoneInfo

import django_filters

from apps.admissions.models import Interview


class InterviewFilterSet(django_filters.FilterSet):
    date = django_filters.DateFilter(method="filter_date")
    interviewer = django_filters.UUIDFilter(field_name="interviewer_id")
    application = django_filters.UUIDFilter(field_name="application_id")

    class Meta:
        model = Interview
        fields = {"status": ["exact"]}

    def filter_date(self, queryset, name, value: datetime.date):
        zone = ZoneInfo(self.request.tenant.timezone)
        start = datetime.datetime.combine(value, datetime.time.min, tzinfo=zone)
        end = datetime.datetime.combine(
            value + datetime.timedelta(days=1), datetime.time.min, tzinfo=zone
        )
        return queryset.filter(scheduled_at__gte=start, scheduled_at__lt=end)
