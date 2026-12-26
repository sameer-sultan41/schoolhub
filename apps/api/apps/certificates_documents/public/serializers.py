"""What anyone holding a certificate's code may learn (ADR-0050)."""

from __future__ import annotations

from django.db import models
from rest_framework import serializers

from apps.certificates_documents.models import TemplateCategory


class PublicStatus(models.TextChoices):
    VALID = "valid", "Valid"
    EXPIRED = "expired", "Expired"
    REVOKED = "revoked", "Revoked"


class PublicCertificateSerializer(serializers.Serializer):
    """No serial, reason, duplicate mark or id: each would tell more than the check needs."""

    certificate_type = serializers.ChoiceField(choices=TemplateCategory.choices)
    holder_name = serializers.CharField(help_text="Blank for a certificate about nobody.")
    issued_on = serializers.DateField(help_text="The issue date in the school's time zone.")
    status = serializers.ChoiceField(choices=PublicStatus.choices)
    school_name = serializers.CharField()
