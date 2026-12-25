"""Tile and figure keys as enums in the OpenAPI schema, as `catalog.schema` does for reports."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from drf_spectacular.extensions import OpenApiSerializerFieldExtension
from rest_framework import serializers

from apps.reporting_analytics.catalog.schema import key_enum
from core.reports.tiles import tiles

if TYPE_CHECKING:
    from drf_spectacular.openapi import AutoSchema


class TileKeyField(serializers.CharField):
    """A registered tile's key."""


class TileFigureKeyField(serializers.CharField):
    """The key of a figure of any registered tile."""


class _TileKeySchema(OpenApiSerializerFieldExtension):
    target_class = TileKeyField

    def get_name(self) -> str:
        return "TileKeyEnum"

    def map_serializer_field(self, auto_schema: AutoSchema, direction: str) -> dict[str, Any]:
        return key_enum(tiles.keys())


class _TileFigureKeySchema(OpenApiSerializerFieldExtension):
    target_class = TileFigureKeyField

    def get_name(self) -> str:
        return "TileFigureKeyEnum"

    def map_serializer_field(self, auto_schema: AutoSchema, direction: str) -> dict[str, Any]:
        return key_enum(tiles.figure_keys())
