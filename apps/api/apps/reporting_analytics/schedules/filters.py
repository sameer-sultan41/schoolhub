from __future__ import annotations

import django_filters

from apps.reporting_analytics.filters import OwnedFilterSet
from apps.reporting_analytics.models import ReportSchedule


class ReportScheduleFilterSet(OwnedFilterSet):
    is_active = django_filters.BooleanFilter()
    # An explicit UUIDFilter: `Meta.fields` on a foreign key validates the id with no tenant bound.
    saved_report_id = django_filters.UUIDFilter()

    class Meta:
        model = ReportSchedule
        fields: list[str] = []
