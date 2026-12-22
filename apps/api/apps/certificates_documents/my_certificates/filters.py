"""Filters for `/my-certificates`."""

from __future__ import annotations

import django_filters

from apps.certificates_documents.models import GeneratedDocument


class MyCertificateFilterSet(django_filters.FilterSet):
    student = django_filters.UUIDFilter(field_name="student_id")

    class Meta:
        model = GeneratedDocument
        fields: list[str] = []
