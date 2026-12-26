"""Request handling for `/purchase-invoices`."""

from __future__ import annotations

from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response

from apps.inventory_assets.models import PurchaseInvoice
from apps.inventory_assets.purchase_invoices import services
from apps.inventory_assets.purchase_invoices.filters import PurchaseInvoiceFilterSet
from apps.inventory_assets.purchase_invoices.serializers import PurchaseInvoiceSerializer
from apps.inventory_assets.purchase_orders.services.drafts import UPDATE_KEY, VIEW_KEY
from apps.inventory_assets.views import FEATURE, STAFF_PERMISSIONS
from core.api.pagination import PageNumberPagination
from core.api.viewsets import ActionResponse, TenantScopedViewSetMixin
from core.audit.services import record_audit
from core.files.serializers import AttachmentDownloadSerializer
from core.files.services import get_download_url, servable_file


class PurchaseInvoiceViewSet(
    TenantScopedViewSetMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    """What suppliers billed for received orders, each a submitted expense in finance."""

    permission_classes = STAFF_PERMISSIONS
    queryset = PurchaseInvoice.objects
    serializer_class = PurchaseInvoiceSerializer
    filterset_class = PurchaseInvoiceFilterSet
    search_fields = ["invoice_no", "purchase_order__po_no", "supplier__name"]
    pagination_class = PageNumberPagination
    ordering_fields = ["invoice_date", "amount", "invoice_no", "created_at"]
    ordering = ["-invoice_date", "-created_at", "id"]
    scope_campus_field = "purchase_order__campus_id"
    required_feature = FEATURE
    required_permission = VIEW_KEY
    required_permission_map = {
        "create": UPDATE_KEY,
        "partial_update": UPDATE_KEY,
        "post_expense": UPDATE_KEY,
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        return super().get_queryset().select_related("purchase_order", "supplier", "expense")

    @extend_schema(
        summary="Record a supplier invoice",
        responses={
            201: PurchaseInvoiceSerializer,
            422: OpenApiResponse(
                description=(
                    "Nothing received yet, a number already recorded, no note on an excess, a "
                    "missing expense category, or an expense finance refuses."
                )
            ),
        },
    )
    def create(self, request: Request) -> Response:
        """`POST /purchase-invoices` — with finance on, it becomes a submitted expense."""
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        invoice = services.create_invoice(
            serializer.validated_data, tenant_id=request.tenant.pk, user=request.user
        )
        data = self.get_serializer(invoice).data
        record_audit(request, "create", invoice, after=data)
        return ActionResponse.ok(data, message="Invoice recorded.", status=status.HTTP_201_CREATED)

    @extend_schema(
        summary="Correct a supplier invoice",
        responses={
            200: PurchaseInvoiceSerializer,
            422: OpenApiResponse(
                description=(
                    "Finance has a live expense for it, a number already recorded, or no note "
                    "on an excess."
                )
            ),
        },
    )
    def partial_update(self, request: Request, pk: str | None = None) -> Response:
        """`PATCH /purchase-invoices/{id}` — never records an expense; `:post-expense` does."""
        invoice = self.get_object()
        serializer = self.get_serializer(invoice, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        update = services.update_invoice(
            self.get_queryset(),
            invoice.pk,
            changes=serializer.validated_data,
            user=request.user,
        )
        return self._changed("update", "Invoice updated.", update)

    @extend_schema(
        summary="Record the invoice in finance",
        request=None,
        responses={
            200: PurchaseInvoiceSerializer,
            422: OpenApiResponse(
                description="Finance is off, there is no category, or finance refuses it."
            ),
        },
    )
    def post_expense(self, request: Request, pk: str | None = None) -> Response:
        """`POST /purchase-invoices/{id}:post-expense` — safe to repeat."""
        update = services.post_expense(self.get_queryset(), self.get_object().pk, user=request.user)
        return self._changed("post_expense", "Expense recorded.", update)

    @extend_schema(
        summary="Open the file of a supplier invoice",
        responses={200: AttachmentDownloadSerializer},
    )
    @action(detail=True, methods=["get"])
    def file(self, request: Request, pk: str | None = None) -> Response:
        """`GET /purchase-invoices/{id}/file` — a short-lived link to the supplier's bill."""
        file = servable_file(self.get_object().file)
        if file is None:
            raise NotFound("This invoice has no file.")
        return ActionResponse.ok({"download_url": get_download_url(file)})

    def _changed(self, verb: str, message: str, update: services.InvoiceUpdate) -> Response:
        if update.after:
            record_audit(
                self.request, verb, update.invoice, before=update.before, after=update.after
            )
        return ActionResponse.ok(self.get_serializer(update.invoice).data, message=message)
