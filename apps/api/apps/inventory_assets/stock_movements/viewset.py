"""Request handling for `/stock-movements`."""

from __future__ import annotations

from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.models import StockMovement
from apps.inventory_assets.stock_movements import services
from apps.inventory_assets.stock_movements.filters import StockMovementFilterSet
from apps.inventory_assets.stock_movements.serializers import (
    StockMovementCreateSerializer,
    StockMovementSerializer,
    StockTransferResultSerializer,
    StockTransferSerializer,
)
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.rbac.permissions import required_declaration, scope_queryset

MAX_KEY_LENGTH = 64

IDEMPOTENCY_KEY = OpenApiParameter(
    name="Idempotency-Key",
    type=str,
    location=OpenApiParameter.HEADER,
    required=True,
    description="A retry with the same key and body returns the first answer and posts nothing.",
)


def _request_key(request: Request) -> str:
    key = (request.headers.get("Idempotency-Key") or "").strip()
    if not key:
        raise ValidationError({"idempotency_key": "An Idempotency-Key header is required."})
    if len(key) > MAX_KEY_LENGTH:
        raise ValidationError(
            {"idempotency_key": f"Use a key of at most {MAX_KEY_LENGTH} characters."}
        )
    return key


class StockMovementViewSet(
    TenantScopedViewSetMixin, mixins.ListModelMixin, viewsets.GenericViewSet
):
    """The stock ledger. A row is never edited or deleted; another movement corrects it."""

    permission_classes = STAFF_PERMISSIONS
    queryset = StockMovement.objects
    serializer_class = StockMovementSerializer
    filterset_class = StockMovementFilterSet
    search_fields = ["stock_item__name", "stock_item__sku", "reference"]
    pagination_class = PageNumberPagination
    ordering_fields = ["moved_at", "quantity"]
    ordering = ["-moved_at", "id"]
    scope_campus_field = "stock_item__campus_id"
    required_feature = FEATURE
    required_permission = services.VIEW_KEY
    required_permission_map = {
        "create": services.CREATE_KEY,
        "transfer": services.CREATE_KEY,
    }
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        # Not the mixin's: a ledger has no soft delete, so there is no `alive()`.
        movements = StockMovement.objects.filter(tenant_id=self.request.tenant.pk)
        declared = required_declaration(self.request, self)
        if declared is None:
            return movements.none()
        return scope_queryset(
            movements, self.request.user, permission=declared, **self.scope_kwargs()
        ).select_related("stock_item", "issued_to_staff")

    @extend_schema(
        summary="Issue stock or take it back",
        parameters=[IDEMPOTENCY_KEY],
        request=StockMovementCreateSerializer,
        responses={
            201: StockMovementSerializer,
            422: OpenApiResponse(
                description="Not enough stock, a record that is refused, or a reused key."
            ),
        },
    )
    def create(self, request: Request) -> Response:
        """`POST /stock-movements` — issue to a staff member or take a return."""
        request_key = _request_key(request)
        serializer = StockMovementCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        fields = serializer.validated_data
        item_id = fields.pop("stock_item_id")
        services.assert_item_reachable(item_id, field="stock_item_id", user=request.user)
        movement, created = services.record_posting(
            services.Posting(
                item_id=item_id, actor_id=request.user.pk, request_key=request_key, **fields
            )
        )
        data = self.get_serializer(movement).data
        if created:
            record_audit(request, "create", movement, after=data)
        return ActionResponse.ok(
            data, message="Stock movement recorded.", status=status.HTTP_201_CREATED
        )

    @extend_schema(
        summary="Transfer stock to another campus",
        parameters=[IDEMPOTENCY_KEY],
        request=StockTransferSerializer,
        responses={
            201: StockTransferResultSerializer,
            422: OpenApiResponse(
                description="Not enough stock, items that do not match, or a reused key."
            ),
        },
    )
    def transfer(self, request: Request) -> Response:
        """`POST /stock-movements:transfer` — out of one campus's item, into another's."""
        request_key = _request_key(request)
        serializer = StockTransferSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        fields = serializer.validated_data
        for field in ("from_item_id", "to_item_id"):
            services.assert_item_reachable(fields[field], field=field, user=request.user)
        outgoing, incoming, created = services.record_transfer(
            **fields, actor_id=request.user.pk, request_key=request_key
        )
        data = StockTransferResultSerializer({"outgoing": outgoing, "incoming": incoming}).data
        if created:
            record_audit(request, "create", outgoing, after=data["outgoing"])
            record_audit(request, "create", incoming, after=data["incoming"])
        return ActionResponse.ok(data, message="Stock transferred.", status=status.HTTP_201_CREATED)
