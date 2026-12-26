"""Row-Level Security on `student_transport_assignments` (ADR-0003)."""

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("transport", "0005_student_transport_assignments")]
    operations = [*rls_operations("student_transport_assignments")]
