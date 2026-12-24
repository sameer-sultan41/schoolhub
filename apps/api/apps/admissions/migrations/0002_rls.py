"""Enable Row-Level Security on every table this module owns."""

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("admissions", "0001_initial")]
    operations = [
        *rls_operations(
            "admission_campaigns",
            "enquiries",
            "leads",
            "applications",
            "application_documents",
            "interviews",
            "admission_decisions",
        ),
    ]
