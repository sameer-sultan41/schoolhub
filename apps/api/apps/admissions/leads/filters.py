"""Filter set for `/leads` (module doc §16: `stage`, `owner`, `score__gte`).

`owner` is `assigned_to`. `score__gte` filters on `lead_score`, which stays null until
AI-ADM-01 ships (D4), so today any value matches no lead.
"""

from __future__ import annotations

import django_filters

from apps.admissions.models import Lead


class LeadFilterSet(django_filters.FilterSet):
    owner = django_filters.UUIDFilter(field_name="assigned_to")
    score__gte = django_filters.NumberFilter(field_name="lead_score", lookup_expr="gte")
    admission_campaign_id = django_filters.UUIDFilter(field_name="admission_campaign_id")
    next_follow_up_at__lte = django_filters.IsoDateTimeFilter(
        field_name="next_follow_up_at", lookup_expr="lte"
    )

    class Meta:
        model = Lead
        fields = {"stage": ["exact"]}
