from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("tenancy", "0011_tenantsettings_onboarding"),
    ]

    operations = [
        migrations.AddField(
            model_name="tenantsettings",
            name="transport",
            field=models.JSONField(
                blank=True,
                db_default={},
                default=dict,
                help_text="Transport config: part_month, require_approval, fee_head_id.",
            ),
        ),
    ]
