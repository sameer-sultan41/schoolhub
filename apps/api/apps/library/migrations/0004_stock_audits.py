# Written by hand: stock audits and their scans, with their RLS policies.

import uuid

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models

from core.tenancy.rls import rls_operations


def base_fields():
    return [
        (
            "id",
            models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False),
        ),
        ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
        ("updated_at", models.DateTimeField(auto_now=True)),
        ("created_by", models.UUIDField(blank=True, editable=False, null=True)),
        ("updated_by", models.UUIDField(blank=True, editable=False, null=True)),
        ("deleted_at", models.DateTimeField(blank=True, db_index=True, null=True)),
        (
            "tenant",
            models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="+",
                to="tenancy.tenant",
            ),
        ),
    ]


class Migration(migrations.Migration):
    dependencies = [
        ("library", "0003_fines"),
        ("school_organization", "0003_show_on_website"),
        ("tenancy", "0012_tenantsettings_library"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="StockAudit",
            fields=[
                *base_fields(),
                (
                    "status",
                    models.CharField(
                        choices=[("open", "In progress"), ("closed", "Closed")],
                        default="open",
                        max_length=10,
                    ),
                ),
                ("started_at", models.DateTimeField()),
                ("closed_at", models.DateTimeField(blank=True, null=True)),
                ("summary", models.JSONField(blank=True, default=dict)),
                ("findings", models.JSONField(blank=True, default=dict)),
                (
                    "book_category",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="+",
                        to="library.bookcategory",
                    ),
                ),
                (
                    "campus",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="+",
                        to="school_organization.campus",
                    ),
                ),
                (
                    "closed_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="+",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    "started_by",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="+",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "db_table": "library_stock_audits",
                "ordering": ["-started_at"],
                "constraints": [
                    models.CheckConstraint(
                        condition=models.Q(
                            models.Q(("closed_at__isnull", True), ("status", "open")),
                            models.Q(("closed_at__isnull", False), ("status", "closed")),
                            _connector="OR",
                        ),
                        name="library_stock_audits_closed_at_matches",
                    ),
                    models.UniqueConstraint(
                        condition=models.Q(("deleted_at__isnull", True), ("status", "open")),
                        fields=("tenant", "campus", "book_category"),
                        name="library_stock_audits_open_unique",
                        nulls_distinct=False,
                    ),
                ],
            },
        ),
        migrations.CreateModel(
            name="StockAuditScan",
            fields=[
                *base_fields(),
                ("scanned_at", models.DateTimeField()),
                (
                    "book_copy",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="+",
                        to="library.bookcopy",
                    ),
                ),
                (
                    "stock_audit",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="scans",
                        to="library.stockaudit",
                    ),
                ),
            ],
            options={
                "db_table": "library_stock_audit_scans",
                "ordering": ["-scanned_at"],
                "constraints": [
                    models.UniqueConstraint(
                        fields=("tenant", "stock_audit", "book_copy"),
                        name="library_stock_audit_scans_copy_unique",
                    ),
                ],
            },
        ),
        *rls_operations("library_stock_audits", "library_stock_audit_scans"),
    ]
