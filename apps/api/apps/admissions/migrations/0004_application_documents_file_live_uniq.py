"""One live `application_documents` row per file (`file_id WHERE deleted_at IS NULL`)."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("admissions", "0003_application_documents_title")]

    operations = [
        migrations.AddConstraint(
            model_name="applicationdocument",
            constraint=models.UniqueConstraint(
                condition=models.Q(("deleted_at__isnull", True)),
                fields=("file",),
                name="application_documents_file_live_uniq",
            ),
        ),
    ]
