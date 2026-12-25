"""Built-in starting points for a template. A school copies one into a draft and edits it."""

from __future__ import annotations

from dataclasses import dataclass, field

from apps.certificates_documents.merge.catalog import MERGE_FIELDS, FieldSource
from apps.certificates_documents.models import SubjectType, TemplateCategory
from apps.certificates_documents.rendering.layout import NameSource


@dataclass(frozen=True)
class StarterTemplate:
    code: str
    name: str
    category: str
    subject_type: str
    body_html: str
    merge_fields: list[dict]
    header_config: dict
    signatory_config: list[dict] = field(
        default_factory=lambda: [{"title": "Principal", "name_source": NameSource.APPROVER.value}]
    )


def record_fields(*keys: str) -> list[dict]:
    """Record fields as a template declares them."""
    return [
        {
            "key": key,
            "label": MERGE_FIELDS[key].label,
            "source": FieldSource.RECORD.value,
            "required": True,
            "requester_may_fill": False,
        }
        for key in keys
    ]


def _manual(slug: str, label: str, *, required: bool) -> dict:
    return {
        "key": f"manual.{slug}",
        "label": label,
        "source": FieldSource.MANUAL.value,
        "required": required,
        "requester_may_fill": False,
    }


def _rows(*rows: tuple[str, str]) -> str:
    cells = "".join(f"<tr><td>{label}</td><td>{{{{{key}}}}}</td></tr>" for label, key in rows)
    return f'<table style="width: 100%"><tbody>{cells}</tbody></table>'


STARTERS: tuple[StarterTemplate, ...] = (
    StarterTemplate(
        code="bonafide",
        name="Bonafide certificate",
        category=TemplateCategory.BONAFIDE.value,
        subject_type=SubjectType.STUDENT.value,
        header_config={"title": "Bonafide Certificate"},
        body_html=(
            "<p>This is to certify that <strong>{{student.full_name}}</strong>, child of "
            "{{student.father_name}}, admission number {{student.admission_no}}, is a bonafide "
            "student of {{tenant.name}} in {{student.class_name}} for the academic session "
            "{{session.name}}.</p><p>Date: {{document.date}}</p>"
        ),
        merge_fields=record_fields(
            "student.full_name",
            "student.father_name",
            "student.admission_no",
            "tenant.name",
            "student.class_name",
            "session.name",
            "document.date",
        ),
    ),
    StarterTemplate(
        code="transfer-certificate",
        name="Transfer certificate",
        category=TemplateCategory.TRANSFER_CERTIFICATE.value,
        subject_type=SubjectType.STUDENT.value,
        header_config={"title": "Transfer Certificate"},
        body_html=(
            _rows(
                ("Student name", "student.full_name"),
                ("Admission number", "student.admission_no"),
                ("Father's name", "student.father_name"),
                ("Date of birth", "student.date_of_birth"),
                ("Date of admission", "student.admission_date"),
                ("Class last attended", "student.class_name"),
                ("Date of leaving", "student.leaving_date"),
                ("Reason for leaving", "manual.leaving_reason"),
                ("Conduct", "manual.conduct"),
            )
            + "<p>Date: {{document.date}}</p>"
        ),
        merge_fields=[
            *record_fields(
                "student.full_name",
                "student.admission_no",
                "student.father_name",
                "student.date_of_birth",
                "student.admission_date",
                "student.class_name",
                "student.leaving_date",
                "document.date",
            ),
            _manual("leaving_reason", "Reason for leaving", required=True),
            _manual("conduct", "Conduct", required=False),
        ],
    ),
    StarterTemplate(
        code="character-certificate",
        name="Character certificate",
        category=TemplateCategory.CHARACTER_CERTIFICATE.value,
        subject_type=SubjectType.STUDENT.value,
        header_config={"title": "Character Certificate"},
        body_html=(
            "<p>This is to certify that <strong>{{student.full_name}}</strong>, child of "
            "{{student.father_name}}, has been a student of {{tenant.name}}. During this time "
            "their character and conduct were {{manual.conduct}}.</p>"
            "<p>Date: {{document.date}}</p>"
        ),
        merge_fields=[
            *record_fields(
                "student.full_name", "student.father_name", "tenant.name", "document.date"
            ),
            _manual("conduct", "Character and conduct", required=True),
        ],
    ),
    StarterTemplate(
        code="experience-letter",
        name="Experience letter",
        category=TemplateCategory.STAFF_EXPERIENCE_LETTER.value,
        subject_type=SubjectType.STAFF.value,
        header_config={"title": "Experience Letter"},
        body_html=(
            "<p>To whom it may concern,</p><p>This is to certify that "
            "<strong>{{staff.full_name}}</strong>, employee number {{staff.employee_number}}, "
            "worked at {{tenant.name}} as {{staff.designation}} from {{staff.joining_date}} to "
            "{{staff.exit_date}}.</p><p>Date: {{document.date}}</p>"
        ),
        merge_fields=record_fields(
            "staff.full_name",
            "staff.employee_number",
            "tenant.name",
            "staff.designation",
            "staff.joining_date",
            "staff.exit_date",
            "document.date",
        ),
    ),
    StarterTemplate(
        code="appointment-letter",
        name="Appointment letter",
        category=TemplateCategory.STAFF_APPOINTMENT_LETTER.value,
        subject_type=SubjectType.STAFF.value,
        header_config={"title": "Appointment Letter"},
        body_html=(
            "<p>Dear {{staff.full_name}},</p><p>We are pleased to appoint you as "
            "{{staff.designation}} at {{tenant.name}}, {{campus.name}}, on a "
            "{{staff.employment_type}} basis from {{staff.joining_date}}.</p>"
            "<p>{{manual.terms}}</p><p>Date: {{document.date}}</p>"
        ),
        merge_fields=[
            *record_fields(
                "staff.full_name",
                "staff.designation",
                "tenant.name",
                "campus.name",
                "staff.employment_type",
                "staff.joining_date",
                "document.date",
            ),
            _manual("terms", "Terms of the appointment", required=False),
        ],
    ),
    StarterTemplate(
        code="staff-noc",
        name="No objection certificate",
        category=TemplateCategory.STAFF_NOC.value,
        subject_type=SubjectType.STAFF.value,
        header_config={"title": "No Objection Certificate"},
        body_html=(
            "<p>This is to certify that {{tenant.name}} has no objection to "
            "<strong>{{staff.full_name}}</strong>, {{staff.designation}}, for the following "
            "purpose: {{document.purpose}}.</p><p>Date: {{document.date}}</p>"
        ),
        merge_fields=record_fields(
            "tenant.name",
            "staff.full_name",
            "staff.designation",
            "document.purpose",
            "document.date",
        ),
    ),
)
