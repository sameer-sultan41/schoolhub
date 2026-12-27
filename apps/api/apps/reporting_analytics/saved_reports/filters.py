from __future__ import annotations

import django_filters

from apps.reporting_analytics.filters import OwnedFilterSet
from apps.reporting_analytics.models import ReportVisibility, SavedReport


class SavedReportFilterSet(OwnedFilterSet):
    report_key = django_filters.CharFilter()
    visibility = django_filters.ChoiceFilter(choices=ReportVisibility.choices)

    class Meta:
        model = SavedReport
        fields: list[str] = []
