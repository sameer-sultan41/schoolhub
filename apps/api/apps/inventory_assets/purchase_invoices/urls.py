"""Routes for `/purchase-invoices`."""

from __future__ import annotations

from django.urls import path
from rest_framework.routers import SimpleRouter

from apps.inventory_assets.purchase_invoices.viewset import PurchaseInvoiceViewSet

router = SimpleRouter(trailing_slash=False)
router.register("purchase-invoices", PurchaseInvoiceViewSet, basename="purchase-invoices")

urlpatterns = [
    path(
        "purchase-invoices/<uuid:pk>:post-expense",
        PurchaseInvoiceViewSet.as_view({"post": "post_expense"}),
        name="purchase-invoices-post-expense",
    ),
    *router.urls,
]
