"""`POST /document-templates:draft-with-ai`: AI-CRT-02, wording for the template editor.

Not wrapped in `ATOMIC_REQUESTS` (urls.py), because the gateway calls the provider with no
transaction open. The checks in `initial` and the audit entry each open their own, since the
tenant binding lasts only as long as a transaction. No template is written.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.settings import api_settings
from rest_framework.views import APIView

from apps.certificates_documents import ai
from apps.certificates_documents.models import DocumentTemplate
from apps.certificates_documents.templates.serializers import (
    TemplateDraftRequestSerializer,
    TemplateDraftResponseSerializer,
)
from apps.certificates_documents.templates.services import assert_category_fits
from apps.certificates_documents.templates.viewset import CREATE_KEY
from apps.certificates_documents.views import FEATURE, STAFF_PERMISSIONS
from core.api.throttling import AIRequestThrottle
from core.api.viewsets import TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.tenancy.context import tenant_atomic

if TYPE_CHECKING:
    from rest_framework.request import Request


class TemplateDraftView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    parser_classes = [JSONParser]
    # The gateway checks the AI flags itself, and records the refusal.
    required_feature = FEATURE
    required_permission = CREATE_KEY
    throttle_classes = [*api_settings.DEFAULT_THROTTLE_CLASSES, AIRequestThrottle]

    def initial(self, request: Request, *args: object, **kwargs: object) -> None:
        with transaction.atomic():
            super().initial(request, *args, **kwargs)

    @extend_schema(
        summary="Draft template wording with AI",
        request=TemplateDraftRequestSerializer,
        responses={200: TemplateDraftResponseSerializer},
    )
    def post(self, request: Request) -> Response:
        """Wording for the editor. Nothing is saved: a person reviews, saves and activates it."""
        body = TemplateDraftRequestSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        wanted = body.validated_data
        assert_category_fits(wanted["category"], wanted["subject_type"])

        draft = ai.draft_template(**wanted, user=request.user, tenant=request.tenant)
        with tenant_atomic(request.tenant.pk):
            # No template exists yet, so the entry has no resource id.
            record_audit(
                request,
                "draft-with-ai",
                DocumentTemplate(id=None),
                after={
                    "category": wanted["category"],
                    "subject_type": wanted["subject_type"],
                    "ai_request_id": str(draft.ai_request_id),
                },
            )
        return Response(
            {
                "data": {
                    "body_html": draft.body_html,
                    "merge_fields": draft.merge_fields,
                    "model": draft.model,
                    "prompt_version": draft.prompt_version,
                    "ai_request_id": str(draft.ai_request_id),
                    "ai_generated": True,
                },
                "meta": {"budget_warning": draft.budget_warning},
            }
        )
