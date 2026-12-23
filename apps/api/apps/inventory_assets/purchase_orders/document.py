"""The printable purchase order for the supplier."""

from __future__ import annotations

import re

from apps.inventory_assets.models import PurchaseOrder, PurchaseOrderItem

_CSS = """
  @page { size: A4; margin: 18mm; }
  body { font-family: sans-serif; font-size: 10pt; }
  h1 { font-size: 16pt; margin: 0 0 2mm; }
  table { width: 100%; border-collapse: collapse; margin-top: 5mm; }
  th, td { padding: 1.5mm; border: 0.2mm solid #999; text-align: left; overflow-wrap: anywhere; }
  .address { white-space: pre-line; }
"""


def order_filename(order: PurchaseOrder) -> str:
    """The number comes from the school's own pattern, so only header-safe characters stay."""
    return f"purchase-order-{re.sub(r'[^A-Za-z0-9._-]+', '-', order.po_no)}.pdf"


def render_order_pdf(order: PurchaseOrder, *, school_name: str, currency: str) -> bytes:
    from core.documents import html, render_pdf

    supplier = order.supplier
    details = [
        {"Field": label, "Value": value}
        for label, value in (
            ("Order number", order.po_no),
            ("Order date", order.order_date or ""),
            ("Expected date", order.expected_date or ""),
            ("Deliver to", order.campus.name),
            ("Supplier", supplier.name),
            ("Contact", supplier.contact_person),
            ("Phone", supplier.phone),
            ("Email", supplier.email),
        )
        if value
    ]
    totals = [
        {"Total": label, f"Amount ({currency})": amount}
        for label, amount in (
            ("Subtotal", order.subtotal),
            ("Tax", order.tax_amount),
            ("Order total", order.total_amount),
        )
    ]
    return render_pdf(
        "<!doctype html><html><head><meta charset='utf-8'>"
        f"<title>{html.text(order.po_no)}</title><style>{_CSS}</style></head><body>"
        f"<h1>{html.text(school_name)}</h1><p>Purchase order</p>"
        f"{html.html_table(details)}"
        f'<p class="address">{html.text(supplier.address)}</p>'
        f"{html.html_table([_line_row(line) for line in order.lines.all()])}"
        f"{html.html_table(totals)}"
        "</body></html>"
    )


def _line_row(line: PurchaseOrderItem) -> dict[str, object]:
    return {
        "No.": line.line_no,
        "Item": line.stock_item.name if line.stock_item else line.description,
        "Quantity": line.quantity,
        "Unit": line.stock_item.unit if line.stock_item else "",
        "Unit price": line.unit_price,
        "Total": line.line_total,
    }
