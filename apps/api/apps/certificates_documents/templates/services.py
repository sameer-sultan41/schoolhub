"""Certificate templates: writing a draft, and moving a version through its lifecycle.

Only a draft can be edited. `new_version` copies any other version into a draft, and
`activate_template` supersedes the active version of the same code and locale (decision 22).
Every write locks every version of the code, in all its languages, before it reads them.
"""

from __future__ import annotations

import copy
import uuid
from typing import NamedTuple

from django.db import IntegrityError, transaction
from rest_framework.exceptions import ValidationError

from apps.certificates_documents.integrity import violates
from apps.certificates_documents.merge.placeholders import (
    assert_body_is_valid,
    assert_no_placeholder_in_a_tag,
)
from apps.certificates_documents.models import (
    TEMPLATE_VERSION_CONSTRAINT,
    DocumentTemplate,
    SubjectType,
    TemplateCategory,
    TemplateStatus,
)
from apps.certificates_documents.rendering.images import ImageUnavailable, read_image
from apps.certificates_documents.rendering.layout import NameSource
from apps.certificates_documents.templates.sanitise import (
    assert_nesting_is_shallow,
    assert_tables_are_narrow,
    clean_body,
)
from apps.certificates_documents.templates.serial_format import assert_serial_format_is_valid
from apps.certificates_documents.uploads import SIGNATURE
from core.api.exceptions import DomainRuleViolation
from core.approvals.chain import validate_chain
from core.files.models import File
from core.files.services import assert_file_usable

# The approver is skipped for these only (decision 8).
AUTO_APPROVABLE_CATEGORIES = frozenset({TemplateCategory.BONAFIDE})
# A second transfer certificate in one session is a duplicate, not a new one (decision 13).
ONE_PER_SESSION_CATEGORIES = frozenset({TemplateCategory.TRANSFER_CERTIFICATE})

CATEGORY_SUBJECTS = {
    TemplateCategory.BONAFIDE: {SubjectType.STUDENT},
    TemplateCategory.TRANSFER_CERTIFICATE: {SubjectType.STUDENT},
    TemplateCategory.CHARACTER_CERTIFICATE: {SubjectType.STUDENT},
    TemplateCategory.STAFF_EXPERIENCE_LETTER: {SubjectType.STAFF},
    TemplateCategory.STAFF_APPOINTMENT_LETTER: {SubjectType.STAFF},
    TemplateCategory.STAFF_NOC: {SubjectType.STAFF},
    TemplateCategory.CUSTOM: set(SubjectType),
}

# What makes versions one family, and what a family is about: fixed once created.
IDENTITY_FIELDS = ("code", "locale", "category", "subject_type")
# The same in every language in use, or a second language could get round one per session.
SHARED_FIELDS = ("category", "subject_type", "one_per_session")
CONTENT_FIELDS = (
    "name",
    "body_html",
    "merge_fields",
    "paper_size",
    "orientation",
    "header_config",
    "signatory_config",
    "requires_approval",
    "approval_chain",
    "one_per_session",
    "requestable_in_portal",
    "serial_format",
)

NOT_A_DRAFT = "Only a draft can be edited. Start a new version instead."
DIFFERS_BY_LANGUAGE = (
    "This differs from the version of this template in another language. Make them the same, or "
    "take the other one out of use first."
)
CODE_IN_USE = "A template with this code and language already exists. Start a new version of it."
SIGNATURE_NOT_USABLE = "This file is not a ready signature image."
SIGNATURE_NOT_READABLE = "This signature image cannot be read. Upload it again."


class Change(NamedTuple):
    """One row before and after a write, both read under the family lock."""

    before: DocumentTemplate
    after: DocumentTemplate


def create_template(*, tenant_id: uuid.UUID, values: dict, actor_id: uuid.UUID) -> DocumentTemplate:
    """A new draft. A code whose every version is retired can be used again."""
    fields = _with_defaults(values)
    fields.update(_checked_content(fields, actor_id=actor_id, stored_signatures=frozenset()))
    try:
        with transaction.atomic():
            family = _lock_family(code=fields["code"], locale=fields["locale"])
            if any(row.status in (TemplateStatus.DRAFT, TemplateStatus.ACTIVE) for row in family):
                raise DomainRuleViolation({"code": CODE_IN_USE})
            _assert_languages_agree(fields, in_use=(TemplateStatus.DRAFT, TemplateStatus.ACTIVE))
            return DocumentTemplate.objects.create(
                tenant_id=tenant_id,
                version=_next_version(family),
                created_by=actor_id,
                updated_by=actor_id,
                **fields,
            )
    except IntegrityError as error:
        # A new code has no row to lock, so two creates can both insert version 1.
        if not violates(error, TEMPLATE_VERSION_CONSTRAINT):
            raise
        raise DomainRuleViolation({"code": CODE_IN_USE}) from error


@transaction.atomic
def update_template(*, template: DocumentTemplate, changes: dict, actor_id: uuid.UUID) -> Change:
    row, _ = _locked(template)
    before = copy.copy(row)
    if row.status != TemplateStatus.DRAFT:
        raise DomainRuleViolation({"status": NOT_A_DRAFT})
    for field in IDENTITY_FIELDS:
        if field in changes and changes[field] != getattr(row, field):
            raise DomainRuleViolation({field: "This cannot change after the template is created."})
    _apply_content(row, changes, actor_id=actor_id)
    row.save()
    return Change(before, row)


@transaction.atomic
def activate_template(
    *, template: DocumentTemplate, actor_id: uuid.UUID
) -> tuple[Change, Change | None]:
    """Make a draft the version in use; returns its change and the superseded version's, if any.

    The content is checked again: a role or a signature file may have gone since the last edit.
    """
    row, family = _locked(template)
    before = copy.copy(row)
    if row.status != TemplateStatus.DRAFT:
        raise DomainRuleViolation({"status": "Only a draft can be activated."})
    _apply_content(row, {}, actor_id=actor_id)
    _assert_languages_agree(
        {field: getattr(row, field) for field in (*IDENTITY_FIELDS, *CONTENT_FIELDS)},
        in_use=(TemplateStatus.ACTIVE,),
    )

    superseded = None
    previous = next((other for other in family if other.status == TemplateStatus.ACTIVE), None)
    if previous is not None:
        # First, because the database allows one active version per code and locale.
        superseded = _set_status(previous, TemplateStatus.SUPERSEDED, actor_id=actor_id)
    row.status = TemplateStatus.ACTIVE
    row.save()
    return Change(before, row), superseded


@transaction.atomic
def new_version(*, template: DocumentTemplate, actor_id: uuid.UUID) -> DocumentTemplate:
    """A draft copy of any version that is not itself a draft; one draft at a time."""
    row, family = _locked(template)
    if any(other.status == TemplateStatus.DRAFT for other in family):
        raise DomainRuleViolation({"status": "This template already has a draft. Edit that one."})
    copied = {field: getattr(row, field) for field in (*IDENTITY_FIELDS, *CONTENT_FIELDS)}
    return DocumentTemplate.objects.create(
        tenant_id=row.tenant_id,
        version=_next_version(family),
        created_by=actor_id,
        updated_by=actor_id,
        **copied,
    )


@transaction.atomic
def deactivate_template(*, template: DocumentTemplate, actor_id: uuid.UUID) -> Change:
    """Take a draft or the active version out of use. The row stays: documents point at it."""
    row, _ = _locked(template)
    if row.status not in (TemplateStatus.DRAFT, TemplateStatus.ACTIVE):
        raise DomainRuleViolation({"status": "This version is already out of use."})
    return _set_status(row, TemplateStatus.DEACTIVATED, actor_id=actor_id)


def _lock_family(*, code: str, locale: str) -> list[DocumentTemplate]:
    versions = DocumentTemplate.objects.alive().filter(code=code)
    # Evaluated for its locks only. Rows that another transaction committed while this one
    # waited are not in its snapshot, so the family is read again by the next statement.
    list(versions.select_for_update().order_by("id").values_list("id", flat=True))
    return list(versions.filter(locale=locale).order_by("id"))


def _assert_languages_agree(values: dict, *, in_use: tuple[TemplateStatus, ...]) -> None:
    """Call it with the code locked. A draft may differ until it is activated."""
    others = (
        DocumentTemplate.objects.alive()
        .filter(code=values["code"], status__in=in_use)
        .exclude(locale=values["locale"])
        .values(*SHARED_FIELDS)
    )
    differing = {
        field for other in others for field in SHARED_FIELDS if other[field] != values[field]
    }
    if differing:
        raise DomainRuleViolation(dict.fromkeys(sorted(differing), DIFFERS_BY_LANGUAGE))


def _locked(template: DocumentTemplate) -> tuple[DocumentTemplate, list[DocumentTemplate]]:
    """The template as it is now, and its family with it, locked."""
    family = _lock_family(code=template.code, locale=template.locale)
    row = next((other for other in family if other.pk == template.pk), None)
    if row is None:
        raise DomainRuleViolation({"status": "This template no longer exists."})
    return row, family


def _next_version(family: list[DocumentTemplate]) -> int:
    return max((row.version for row in family), default=0) + 1


def _set_status(row: DocumentTemplate, status: TemplateStatus, *, actor_id: uuid.UUID) -> Change:
    before = copy.copy(row)
    row.status = status
    row.updated_by = actor_id
    row.save(update_fields=["status", "updated_by", "updated_at"])
    return Change(before, row)


def _with_defaults(values: dict) -> dict:
    unsaved = DocumentTemplate()
    return {
        field: values.get(field, getattr(unsaved, field))
        for field in (*IDENTITY_FIELDS, *CONTENT_FIELDS)
    }


def _apply_content(row: DocumentTemplate, changes: dict, *, actor_id: uuid.UUID) -> None:
    values = {field: getattr(row, field) for field in (*IDENTITY_FIELDS, *CONTENT_FIELDS)}
    stored = frozenset(
        signatory["signature_file_id"]
        for signatory in row.signatory_config
        if signatory.get("signature_file_id")
    )
    checked = _checked_content({**values, **changes}, actor_id=actor_id, stored_signatures=stored)
    for field, value in checked.items():
        setattr(row, field, value)
    row.updated_by = actor_id


def _checked_content(
    values: dict, *, actor_id: uuid.UUID, stored_signatures: frozenset[str]
) -> dict:
    """The content fields as they are stored, or a refusal keyed to the field at fault."""
    category, subject_type = values["category"], values["subject_type"]
    _assert_subject_rules(values)
    if values["serial_format"]:
        assert_serial_format_is_valid(values["serial_format"])
    # Checked before cleaning as well, because cleaning drops some attributes silently.
    assert_no_placeholder_in_a_tag(values["body_html"])
    body = clean_body(values["body_html"])
    assert_nesting_is_shallow(body)
    assert_tables_are_narrow(body)
    assert_body_is_valid(body, values["merge_fields"], subject_type)
    return {
        **{field: values[field] for field in CONTENT_FIELDS},
        "body_html": body,
        "signatory_config": _checked_signatories(
            values["signatory_config"], actor_id=actor_id, stored_signatures=stored_signatures
        ),
        "approval_chain": _checked_chain(values["approval_chain"], subject_type=subject_type),
        "one_per_session": values["one_per_session"] or category in ONE_PER_SESSION_CATEGORIES,
    }


def _assert_subject_rules(values: dict) -> None:
    category, subject_type = values["category"], values["subject_type"]
    if subject_type not in CATEGORY_SUBJECTS[category]:
        raise DomainRuleViolation(
            {"subject_type": f"A {category} template is not about a {subject_type}."}
        )
    if not values["requires_approval"] and category not in AUTO_APPROVABLE_CATEGORIES:
        raise DomainRuleViolation(
            {"requires_approval": "Only bonafide certificates can be issued without approval."}
        )
    if subject_type != SubjectType.STUDENT:
        # Staff documents have no session, and only students and guardians use the portal.
        for field in ("one_per_session", "requestable_in_portal"):
            if values[field]:
                raise DomainRuleViolation({field: "This applies to student templates only."})


def _checked_chain(chain: list[dict] | None, *, subject_type: str) -> list[dict] | None:
    if chain is None:
        return None
    try:
        # Only staff have a manager who could take a `reports_to` step (decision 5).
        return validate_chain(chain, allow_reports_to=subject_type == SubjectType.STAFF)
    except ValidationError as error:
        raise ValidationError({"approval_chain": error.detail}) from error


def _checked_signatories(
    signatories: list[dict], *, actor_id: uuid.UUID, stored_signatures: frozenset[str]
) -> list[dict]:
    checked = []
    for signatory in signatories:
        fixed = signatory["name_source"] == NameSource.FIXED
        name = signatory.get("name", "")
        file_id = signatory.get("signature_file_id")
        if fixed and not name:
            raise DomainRuleViolation({"signatory_config": "A fixed signatory needs a name."})
        if not fixed and (name or file_id):
            raise DomainRuleViolation(
                {
                    "signatory_config": "The approver's name is filled in at issue, so this "
                    "signatory cannot have a fixed name or signature."
                }
            )
        if file_id:
            _assert_signature_usable(
                file_id, uploaded_by=None if str(file_id) in stored_signatures else actor_id
            )
        checked.append(
            {
                "title": signatory["title"],
                "name_source": str(signatory["name_source"]),
                "name": name,
                "signature_file_id": str(file_id) if file_id else None,
            }
        )
    return checked


def _assert_signature_usable(file_id: uuid.UUID | str, *, uploaded_by: uuid.UUID | None) -> None:
    file = File.objects.alive().filter(pk=file_id).first()
    if file is None:
        # Another school's file is refused as if it did not exist (ADR-0004).
        raise DomainRuleViolation({"signatory_config": SIGNATURE_NOT_USABLE})
    assert_file_usable(
        file=file, purpose=SIGNATURE.key, uploaded_by=uploaded_by, field="signatory_config"
    )
    try:
        read_image(file.pk, purpose=SIGNATURE.key)
    except ImageUnavailable:
        raise DomainRuleViolation({"signatory_config": SIGNATURE_NOT_READABLE}) from None
