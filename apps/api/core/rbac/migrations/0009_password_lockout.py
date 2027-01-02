from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("rbac", "0008_narrow_student_and_result_viewers"),
    ]

    operations = [
        migrations.AddField(
            model_name="user",
            name="password_failed_attempts",
            field=models.PositiveSmallIntegerField(db_default=0, default=0),
        ),
        migrations.AddField(
            model_name="user",
            name="password_last_failed_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
