"""RLS for `student_charges`, and the billed period of invoices issued before it was stored.

The period is read from the label generation wrote: `2026-09`, or the term's name. A label
that matches neither, such as a renamed term's, stays null, and a charge source then never
catches that month up. An invoice with no fee structure was entered by hand and stays null.
"""

import calendar
import datetime
import re

from django.db import migrations

from core.tenancy.context import TENANT_GUC
from core.tenancy.rls import rls_operations

MONTH_LABEL = re.compile(r"\d{4}-(0[1-9]|1[0-2])")


def _period(*, label, session, terms):
    """The label's dates clamped to the session, as generation did, or None."""
    if MONTH_LABEL.fullmatch(label):
        year, month = (int(part) for part in label.split("-"))
        start = datetime.date(year, month, 1)
        end = datetime.date(year, month, calendar.monthrange(year, month)[1])
    elif (session.pk, label) in terms:
        start, end = terms[(session.pk, label)]
    else:
        return None
    start, end = max(start, session.start_date), min(end, session.end_date)
    return (start, end) if start <= end else None


def backfill_invoice_periods(apps, schema_editor) -> None:
    """One tenant bound at a time: `fee_invoices` has FORCE RLS (examinations 0012)."""
    from django.db import connection as default_connection

    connection = schema_editor.connection if schema_editor is not None else default_connection
    tenant_model = apps.get_model("tenancy", "Tenant")
    invoice_model = apps.get_model("fees_finance", "FeeInvoice")
    session_model = apps.get_model("school_organization", "AcademicSession")
    term_model = apps.get_model("school_organization", "Term")
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_setting(%s, true)", [TENANT_GUC])
        previous = cursor.fetchone()[0] or ""
        for tenant_id in tenant_model.objects.values_list("pk", flat=True):
            cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, str(tenant_id)])
            unstamped = invoice_model._base_manager.filter(
                tenant_id=tenant_id,
                fee_structure__isnull=False,
                period_label__isnull=False,
                period_start__isnull=True,
            )
            billed = list(
                unstamped.order_by().values_list("academic_session_id", "period_label").distinct()
            )
            sessions = session_model._base_manager.in_bulk({session_id for session_id, _ in billed})
            terms = {
                (term.academic_session_id, term.name): (term.start_date, term.end_date)
                for term in term_model._base_manager.filter(
                    academic_session_id__in=sessions, deleted_at__isnull=True
                )
            }
            for session_id, label in billed:
                period = _period(label=label, session=sessions[session_id], terms=terms)
                if period is not None:
                    unstamped.filter(academic_session_id=session_id, period_label=label).update(
                        period_start=period[0], period_end=period[1]
                    )
        cursor.execute("SELECT set_config(%s, %s, true)", [TENANT_GUC, previous])


class Migration(migrations.Migration):
    dependencies = [
        ("fees_finance", "0015_student_charges_and_invoice_periods"),
        ("school_organization", "0003_show_on_website"),
        ("tenancy", "0015_tenantsettings_transport"),
    ]

    operations = [
        *rls_operations("student_charges"),
        migrations.RunPython(backfill_invoice_periods, migrations.RunPython.noop),
    ]
