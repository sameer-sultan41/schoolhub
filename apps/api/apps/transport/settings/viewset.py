"""`/api/v1/transport-settings` and the fee heads its form offers."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework.parsers import JSONParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.fees_finance.services import FEATURE as FINANCE_FEATURE
from apps.fees_finance.services import expense_category_options
from apps.transport.settings import services
from apps.transport.settings.serializers import (
    TransportExpenseCategoryListSerializer,
    TransportExpenseCategoryMetaSerializer,
    TransportExpenseCategorySerializer,
    TransportFeeHeadSerializer,
    TransportSettingsSerializer,
    TransportSettingsUpdateSerializer,
)
from apps.transport.views import FEATURE, STAFF_PERMISSIONS
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import effective_permission_keys
from core.tenancy.features import is_feature_enabled

if TYPE_CHECKING:
    from rest_framework.request import Request

SCHOOL_SETTINGS_UPDATE = "school.settings.update"


def expense_categories_response(request: Request) -> Response:
    """The active expense categories, and whether finance is on: an empty list alone can't say."""
    finance_enabled = is_feature_enabled(FINANCE_FEATURE, tenant_id=request.tenant.pk)
    meta = TransportExpenseCategoryMetaSerializer({"finance_enabled": finance_enabled})
    rows = TransportExpenseCategorySerializer(expense_category_options(), many=True)
    return Response({"data": rows.data, "meta": meta.data})


class TransportSettingsView(TenantScopedViewSetMixin, APIView):
    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "transport.settings.view"
    required_permission_map = {"patch": "transport.settings.update"}
    serializer_class = TransportSettingsSerializer
    # JSON only: an HTML form body reads a missing checkbox as false.
    parser_classes = [JSONParser]

    @extend_schema(
        summary="Read the transport settings", responses={200: TransportSettingsSerializer}
    )
    def get(self, request: Request) -> Response:
        return ActionResponse.ok(services.settings_state(services.transport_settings()))

    @extend_schema(
        summary="Change the transport settings",
        request=TransportSettingsUpdateSerializer,
        responses={200: TransportSettingsSerializer},
    )
    def patch(self, request: Request) -> Response:
        body = TransportSettingsUpdateSerializer(data=request.data)
        body.is_valid(raise_exception=True)

        with transaction.atomic():
            row, before, after = services.update_transport_settings(
                tenant_id=request.tenant.pk,
                changes=body.validated_data,
                actor_id=request.user.pk,
                may_change_approval=(
                    SCHOOL_SETTINGS_UPDATE in effective_permission_keys(request.user)
                ),
            )

        state = services.settings_state(after)
        record_audit(request, "update", row, before=services.settings_state(before), after=state)
        return ActionResponse.ok(state, message="Transport settings updated.")


class TransportFeeHeadsView(TenantScopedViewSetMixin, APIView):
    """The settings form's options: a transport manager cannot read `/fee-heads`."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "transport.settings.view"
    serializer_class = TransportFeeHeadSerializer

    @extend_schema(
        summary="List the fee heads transport can be billed under",
        responses={200: TransportFeeHeadSerializer(many=True)},
    )
    def get(self, request: Request) -> Response:
        heads = services.transport_fee_heads()
        return ActionResponse.ok(TransportFeeHeadSerializer(heads, many=True).data)


class TransportExpenseCategoriesView(TenantScopedViewSetMixin, APIView):
    """The same options as the maintenance form's; whoever edits the settings may lack its key."""

    permission_classes = STAFF_PERMISSIONS
    required_feature = FEATURE
    required_permission = "transport.settings.view"
    serializer_class = TransportExpenseCategorySerializer

    @extend_schema(
        summary="List the expense categories maintenance costs can default to",
        responses={200: TransportExpenseCategoryListSerializer},
    )
    def get(self, request: Request) -> Response:
        return expense_categories_response(request)
