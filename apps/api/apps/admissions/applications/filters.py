"""Filter set for `/applications` (module doc §16: `campaign`, `status`)."""

from __future__ import annotations

import django_filters

from apps.admissions.models import Application


class ApplicationFilterSet(django_filters.FilterSet):
    campaign = django_filters.UUIDFilter(field_name="admission_campaign_id")
    class_id = django_filters.UUIDFilter(field_name="school_class_id")

    class Meta:
        model = Application
        fields = {"status": ["exact"], "submitted_via": ["exact"]}
