"""The public upload slots (D6, ADR-0043): a pending File's application, type and title."""

import uuid

import django.db.models.deletion
from django.db import migrations, models

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [
        ("admissions", "0006_interviews_reminder_sent_at"),
        ("files", "0002_rls_policies"),
    ]

    operations = [
        migrations.CreateModel(
            name="ApplicationDocumentUpload",
            fields=[
                (
                    "id",
                    models.UUIDField(
                        default=uuid.uuid4, editable=False, primary_key=True, serialize=False
                    ),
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
                (
                    "document_type",
                    models.CharField(
                        choices=[
                            ("birth_certificate", "Birth certificate"),
                            ("photo", "Photo"),
                            ("transfer_certificate", "Transfer certificate"),
                            ("report_card", "Report card"),
                            ("id_document", "ID document"),
                            ("guardian_id", "Guardian ID"),
                            ("other", "Other"),
                        ],
                        max_length=30,
                    ),
                ),
                ("title", models.CharField(blank=True, default="", max_length=160)),
                (
                    "application",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="uploads",
                        to="admissions.application",
                    ),
                ),
                (
                    "file",
                    models.ForeignKey(
                        db_column="file_id",
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="+",
                        to="files.file",
                    ),
                ),
            ],
            options={
                "db_table": "application_document_uploads",
                "ordering": ["created_at"],
                "constraints": [
                    models.UniqueConstraint(
                        fields=("file",), name="application_document_uploads_file_uniq"
                    ),
                ],
                "indexes": [
                    models.Index(
                        fields=["tenant", "application", "document_type"],
                        name="app_doc_uploads_type_idx",
                    ),
                ],
            },
        ),
        *rls_operations("application_document_uploads"),
    ]
