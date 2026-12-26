"""Filters for `/document-templates`."""

from __future__ import annotations

import django_filters

from apps.certificates_documents.models import DocumentTemplate


class DocumentTemplateFilterSet(django_filters.FilterSet):
    class Meta:
        model = DocumentTemplate
        fields = {
            "status": ["exact"],
            "category": ["exact"],
            "subject_type": ["exact"],
            "code": ["exact"],
            "locale": ["exact"],
            "requestable_in_portal": ["exact"],
        }
