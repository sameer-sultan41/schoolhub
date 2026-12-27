"""`POST /reports:query`: AI-RPT-01, a report from a question in everyday words."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework.response import Response
from rest_framework.settings import api_settings

from apps.reporting_analytics import ai
from apps.reporting_analytics.ask.serializers import (
    ReportAnswerSerializer,
    ReportQuestionResponseSerializer,
    ReportQuestionSerializer,
)
from apps.reporting_analytics.ask.services import answer_question, audit_details
from apps.reporting_analytics.catalog.viewset import ReportCatalogView
from apps.reporting_analytics.permissions import QUERY_KEY
from core.ai.features import ai_feature_enabled
from core.ai.models import AIRequest
from core.api.throttling import AIRequestThrottle
from core.audit.services import record_audit
from core.tenancy.context import tenant_atomic

if TYPE_CHECKING:
    from rest_framework.request import Request


class ReportQuestionView(ReportCatalogView):
    """`non_atomic_requests` (urls.py), so every database read opens its own tenant transaction
    and none is open while the provider is called (ADR-0035).
    """

    required_permission = QUERY_KEY
    throttle_classes = [*api_settings.DEFAULT_THROTTLE_CLASSES, AIRequestThrottle]

    def initial(self, request: Request, *args: object, **kwargs: object) -> None:
        with transaction.atomic():
            super().initial(request, *args, **kwargs)

    @extend_schema(
        operation_id="reports_query",
        summary="Ask for a report in everyday words",
        request=ReportQuestionSerializer,
        responses={200: ReportQuestionResponseSerializer},
    )
    def post(self, request: Request) -> Response:
        """The report AI chose and its rows, exactly as `/reports/{key}:run` returns them.

        When the question leaves something open, `resolved` holds what is known and nothing runs.
        When AI cannot choose or cannot answer, `suggestions` names reports to pick from. 403 when
        the feature is off for the school.
        """
        body = ReportQuestionSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        question = body.validated_data["question"]
        user, tenant = request.user, request.tenant

        with tenant_atomic(tenant.pk):
            # When off, nothing is read and the gateway refuses and records it.
            if ai_feature_enabled(ai.FEATURE_FLAG, tenant_id=tenant.pk):
                context = ai.read_context(user=user, tenant=tenant)
            else:
                context = ai.QuestionContext(today=tenant.local_date())
        read = ai.interpret(question=question, context=context, user=user, tenant=tenant)
        with tenant_atomic(tenant.pk):
            answer = answer_question(
                question, read.reading, user=user, tenant=tenant, on=context.today
            )
            if answer.resolved is not None:
                asked = AIRequest.objects.get(pk=read.request_id)
                details = audit_details(answer.resolved, answer.result)
                record_audit(request, "query", asked, after=details)
            data = ReportAnswerSerializer(answer).data
        # Pre-shaped `{data, meta}`, as the other AI endpoints return it.
        return Response(
            {
                "data": data,
                "meta": {
                    "ai_request_id": read.request_id,
                    "budget_warning": read.budget_warning,
                },
            }
        )
