"""Add the `hr` notification category, used by `hr_leave`'s leave notices."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("notifications", "0004_external_recipients")]

    operations = [
        migrations.AlterField(
            model_name="notification",
            name="category",
            field=models.CharField(
                choices=[
                    ("attendance", "Attendance"),
                    ("fees", "Fees"),
                    ("exams", "Exams"),
                    ("library", "Library"),
                    ("transport", "Transport"),
                    ("academic", "Academic"),
                    ("hr", "HR"),
                    ("general", "General"),
                    ("emergency", "Emergency"),
                ],
                default="general",
                max_length=30,
            ),
        ),
    ]
