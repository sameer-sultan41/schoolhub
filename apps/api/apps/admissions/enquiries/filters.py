"""Filter set for `/enquiries` (module doc §16: `source`, `status`).

Foreign keys are explicit `UUIDFilter`s, never `Meta.fields` entries (see
`campaigns/filters.py`).
"""

from __future__ import annotations

import django_filters

from apps.admissions.models import Enquiry


class EnquiryFilterSet(django_filters.FilterSet):
    admission_campaign_id = django_filters.UUIDFilter(field_name="admission_campaign_id")
    handled_by = django_filters.UUIDFilter(field_name="handled_by")

    class Meta:
        model = Enquiry
        fields = {"source": ["exact"], "status": ["exact"]}
