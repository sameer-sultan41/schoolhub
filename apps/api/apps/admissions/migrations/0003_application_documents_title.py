"""`application_documents.title`: names an `other` document (D11's enrollment type map)."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("admissions", "0002_rls")]

    operations = [
        migrations.AddField(
            model_name="applicationdocument",
            name="title",
            field=models.CharField(
                blank=True,
                default="",
                help_text=(
                    "Names an `other` document; enrollment keeps it on the student's copy (D11)."
                ),
                max_length=160,
            ),
        ),
    ]
