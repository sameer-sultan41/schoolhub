"""Keep a stock item's name and unit on the lines of a submitted order."""

from __future__ import annotations

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("inventory_assets", "0024_purchase_invoices_rls_policies"),
    ]

    operations = [
        migrations.AddField(
            model_name="purchaseorderitem",
            name="item_name",
            field=models.CharField(blank=True, default="", max_length=150),
        ),
        migrations.AddField(
            model_name="purchaseorderitem",
            name="item_unit",
            field=models.CharField(blank=True, default="", max_length=20),
        ),
    ]
