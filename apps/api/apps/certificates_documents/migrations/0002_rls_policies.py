"""Enable Row-Level Security on every tenant-owned table this module owns.

`certificate_verification_routes` is platform scope: the public page reads it before any tenant
is known, so it deliberately has no policy. A composite foreign key ties its tenant to its
certificate's instead.
"""

from django.db import migrations

from core.tenancy.rls import rls_operations


class Migration(migrations.Migration):
    dependencies = [("certificates_documents", "0001_initial")]
    operations = [
        *rls_operations(
            "document_templates",
            "generated_documents",
            "certificate_approvals",
            "issued_certificates",
        ),
        migrations.RunSQL(
            sql=(
                "ALTER TABLE certificate_verification_routes "
                "ADD CONSTRAINT certificate_routes_certificate_tenant_fk "
                "FOREIGN KEY (certificate_id, tenant_id) "
                "REFERENCES issued_certificates (id, tenant_id) "
                "DEFERRABLE INITIALLY DEFERRED;"
            ),
            reverse_sql=(
                "ALTER TABLE certificate_verification_routes "
                "DROP CONSTRAINT IF EXISTS certificate_routes_certificate_tenant_fk;"
            ),
        ),
    ]
