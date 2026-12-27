"""Report and column keys as enums in the OpenAPI schema.

The values come from the registry when the schema is generated, so the dashboard's typecheck
fails while a report or a column has no translation.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from drf_spectacular.extensions import OpenApiSerializerFieldExtension
from rest_framework import serializers

from core.reports.registry import registry

if TYPE_CHECKING:
    from drf_spectacular.openapi import AutoSchema


class ReportKeyField(serializers.CharField):
    """A registered report's key."""


class ReportColumnKeyField(serializers.CharField):
    """The key of a column of any registered report."""


def key_enum(values: list[str]) -> dict[str, Any]:
    # An empty `enum` is not valid OpenAPI, so with nothing registered this is a plain string.
    return {"type": "string", "enum": values} if values else {"type": "string"}


class _ReportKeySchema(OpenApiSerializerFieldExtension):
    target_class = ReportKeyField

    def get_name(self) -> str:
        return "ReportKeyEnum"

    def map_serializer_field(self, auto_schema: AutoSchema, direction: str) -> dict[str, Any]:
        return key_enum(registry.keys())


class _ReportColumnKeySchema(OpenApiSerializerFieldExtension):
    target_class = ReportColumnKeyField

    def get_name(self) -> str:
        return "ReportColumnKeyEnum"

    def map_serializer_field(self, auto_schema: AutoSchema, direction: str) -> dict[str, Any]:
        return key_enum(registry.column_keys())
