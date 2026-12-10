"""Filter set for `/admission-decisions` (module doc §16: `status`, `campaign`).

`?status=pending_approval` is the approver queue.
"""

from __future__ import annotations

import django_filters

from apps.admissions.models import AdmissionDecision


class AdmissionDecisionFilterSet(django_filters.FilterSet):
    campaign = django_filters.UUIDFilter(field_name="application__admission_campaign_id")
    application = django_filters.UUIDFilter(field_name="application_id")

    class Meta:
        model = AdmissionDecision
        fields = {"status": ["exact"], "decision": ["exact"]}
