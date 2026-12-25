"""The record fields a template may print. Medical, religion and national-id data is left out."""

from __future__ import annotations

from dataclasses import dataclass

from django.db import models

from apps.certificates_documents.models import SubjectType

DOCUMENT_DATE = "document.date"
DOCUMENT_PURPOSE = "document.purpose"
TENANT_NAME = "tenant.name"


class FieldSource(models.TextChoices):
    RECORD = "record", "Record"
    MANUAL = "manual", "Manual"


@dataclass(frozen=True)
class MergeField:
    """`subject_type` is None for a field every template may use."""

    key: str
    label: str
    subject_type: str | None
    sample: str


_STUDENT = SubjectType.STUDENT.value
_STAFF = SubjectType.STAFF.value

_FIELDS = (
    MergeField("student.full_name", "Student name", _STUDENT, "Ayesha Khan"),
    MergeField("student.admission_no", "Admission number", _STUDENT, "ADM-00123"),
    MergeField("student.date_of_birth", "Date of birth", _STUDENT, "2012-04-15"),
    MergeField("student.gender", "Gender", _STUDENT, "Female"),
    MergeField("student.father_name", "Father's name", _STUDENT, "Imran Khan"),
    MergeField("student.mother_name", "Mother's name", _STUDENT, "Sana Khan"),
    MergeField("student.class_name", "Class", _STUDENT, "Grade 8"),
    MergeField("student.section_name", "Section", _STUDENT, "A"),
    MergeField("student.roll_no", "Roll number", _STUDENT, "17"),
    MergeField("student.admission_date", "Admission date", _STUDENT, "2019-08-05"),
    MergeField("student.leaving_date", "Leaving date", _STUDENT, "2026-03-31"),
    MergeField("staff.full_name", "Staff name", _STAFF, "Bilal Ahmed"),
    MergeField("staff.employee_number", "Employee number", _STAFF, "EMP-0042"),
    MergeField("staff.designation", "Designation", _STAFF, "Senior Teacher"),
    MergeField("staff.department", "Department", _STAFF, "Science"),
    MergeField("staff.joining_date", "Joining date", _STAFF, "2018-08-01"),
    MergeField("staff.exit_date", "Exit date", _STAFF, "2026-06-30"),
    MergeField("staff.employment_type", "Employment type", _STAFF, "Full time"),
    MergeField("session.name", "Academic session", None, "2026-27"),
    MergeField("campus.name", "Campus", None, "Main Campus"),
    MergeField(TENANT_NAME, "School name", None, "Sample School"),
    MergeField(DOCUMENT_DATE, "Date on the document", None, "2026-01-01"),
    MergeField(DOCUMENT_PURPOSE, "Purpose", None, "Scholarship application"),
)

MERGE_FIELDS: dict[str, MergeField] = {field.key: field for field in _FIELDS}


def is_available(field: MergeField, subject_type: str) -> bool:
    return field.subject_type is None or field.subject_type == subject_type


def sample_merge_data(merge_fields: list[dict], *, school_name: str) -> dict[str, str]:
    """A printable value for every declared field: the catalogue sample, or a manual field's label.

    The school's own name is not personal data, so a preview prints it.
    """
    samples = {key: field.sample for key, field in MERGE_FIELDS.items()}
    samples[TENANT_NAME] = school_name
    return {
        field["key"]: samples.get(field["key"], f"[{field.get('label', '')}]")
        for field in merge_fields
    }
