"""Request and response shapes of `/reports:query`."""

from __future__ import annotations

from rest_framework import serializers

from apps.reporting_analytics.ai import MAX_SUGGESTIONS, QUESTION_MAX_LENGTH
from apps.reporting_analytics.catalog.periods import COMPARISONS
from apps.reporting_analytics.catalog.schema import ReportKeyField
from apps.reporting_analytics.catalog.serializers import (
    ReportPeriodSerializer,
    ReportRunSerializer,
)


class ReportQuestionSerializer(serializers.Serializer):
    question = serializers.CharField(
        max_length=QUESTION_MAX_LENGTH, help_text="What you want to know, in everyday words."
    )


class ResolvedReportSerializer(serializers.Serializer):
    """What AI chose, in the shape `/reports/{key}:run` takes."""

    report_key = ReportKeyField()
    filters = serializers.DictField(
        child=serializers.CharField(allow_null=True),
        help_text="Values by filter name; null is a filter you still have to fill in.",
    )
    period = ReportPeriodSerializer(
        allow_null=True, help_text="Null when the report has none, or you still have to choose it."
    )
    compare = serializers.ChoiceField(choices=COMPARISONS, allow_null=True)


class ReportAnswerSerializer(serializers.Serializer):
    resolved = ResolvedReportSerializer(allow_null=True)
    result = ReportRunSerializer(
        allow_null=True, help_text="As `/reports/{key}:run` returns it; null when nothing ran."
    )
    suggestions = serializers.ListField(
        child=ReportKeyField(),
        max_length=MAX_SUGGESTIONS,
        help_text="Reports you can run, when AI could not choose one.",
    )


class ReportAnswerMetaSerializer(serializers.Serializer):
    ai_request_id = serializers.UUIDField(
        allow_null=True,
        help_text="For POST /ai/requests/{id}:feedback; null when AI gave no answer.",
    )
    budget_warning = serializers.BooleanField(
        help_text="True when most or all of the AI allowance is used."
    )


class ReportQuestionResponseSerializer(serializers.Serializer):
    data = ReportAnswerSerializer()
    meta = ReportAnswerMetaSerializer()
