# Written by hand: library fines, with their RLS policy.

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
        ("library", "0002_circulation"),
        ("fees_finance", "0013_merge_online_payments_and_expense_submitted_by"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="LibraryFine",
            fields=[
                *base_fields(),
                (
                    "fine_type",
                    models.CharField(
                        choices=[("overdue", "Overdue"), ("lost", "Lost"), ("damage", "Damage")],
                        max_length=10,
                    ),
                ),
                ("amount", models.DecimalField(decimal_places=2, max_digits=12)),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("pending", "Pending"),
                            ("posted", "Posted"),
                            ("waived", "Waived"),
                        ],
                        default="pending",
                        max_length=10,
                    ),
                ),
                ("waived_reason", models.TextField(blank=True, default="")),
                (
                    "book_issue",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="fines",
                        to="library.bookissue",
                    ),
                ),
                (
                    "library_member",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="fines",
                        to="library.librarymember",
                    ),
                ),
                (
                    "posted_fine",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="+",
                        to="fees_finance.fine",
                    ),
                ),
                (
                    "assessed_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="+",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    "waived_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="+",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "db_table": "library_fines",
                "ordering": ["-created_at"],
                "indexes": [
                    models.Index(
                        fields=["tenant", "library_member", "status"],
                        name="library_fines_member_idx",
                    ),
                ],
                "constraints": [
                    models.CheckConstraint(
                        condition=models.Q(("amount__gte", 0)),
                        name="library_fines_amount_not_negative",
                    ),
                    models.UniqueConstraint(
                        condition=models.Q(("deleted_at__isnull", True)),
                        fields=("tenant", "book_issue", "fine_type"),
                        name="library_fines_loan_type_unique",
                    ),
                    models.UniqueConstraint(
                        condition=models.Q(
                            ("deleted_at__isnull", True), ("posted_fine__isnull", False)
                        ),
                        fields=("tenant", "posted_fine"),
                        name="library_fines_posted_fine_unique",
                    ),
                ],
            },
        ),
        *rls_operations("library_fines"),
    ]
