"""Serializer fields for the tenant's timezone and currency.

Shared by `/school-settings`, `/campuses` and the platform console's tenant forms, so one rule
decides what each accepts (module doc §11). No country is assumed for a school.
"""

from __future__ import annotations

from rest_framework import serializers

from apps.school_organization import services
from core.money.currencies import is_iso_currency


class TimezoneField(serializers.CharField):
    """An IANA timezone name, e.g. ``Asia/Karachi``."""

    default_error_messages = {"not_iana": "'{value}' is not a valid IANA timezone."}

    def __init__(self, **kwargs) -> None:
        super().__init__(**{"max_length": 64, **kwargs})

    def to_internal_value(self, data) -> str:
        value = super().to_internal_value(data)
        if not services.is_valid_timezone(value):
            self.fail("not_iana", value=value)
        return value


class CurrencyField(serializers.CharField):
    """An ISO 4217 currency code, stored in upper case."""

    default_error_messages = {"not_iso": "'{value}' is not a valid ISO 4217 currency code."}

    def __init__(self, **kwargs) -> None:
        super().__init__(**{"min_length": 3, "max_length": 3, **kwargs})

    def to_internal_value(self, data) -> str:
        value = super().to_internal_value(data).upper()
        if not is_iso_currency(value):
            self.fail("not_iso", value=value)
        return value
