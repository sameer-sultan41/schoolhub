"""The two-step upload flow (api-architecture.md §2.8).

    POST /api/v1/files            -> {file_id, upload_url, ...}, row is `pending`
    (client PUTs the bytes directly to upload_url, or POSTs a form for presign="post")
    POST /api/v1/files/{id}:confirm -> row flips to `ready` (or `quarantined`)

Kept as services, not inline in the view, so a Celery import job (a later PR)
can drive the same flow without going through HTTP.
"""

from __future__ import annotations

import io
import logging
import uuid
from typing import IO, Literal

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from django.utils.http import content_disposition_header

from core.api.exceptions import CodedAPIException, Conflict, DomainRuleViolation
from core.files.models import File, FileStatus, FileVisibility
from core.files.purposes import registry as upload_purposes
from core.files.storage import NullPresigner, get_presigner, storage_key_for
from core.tenancy.context import tenant_atomic
from core.tenancy.locks import AdvisoryLockNamespace, advisory_xact_lock
from core.tenancy.quotas import check_quota

logger = logging.getLogger(__name__)


class PublicUploadBudgetExhausted(CodedAPIException):
    """The school's anonymous pending uploads already hold the most bytes they may reserve."""

    status_code = 409
    default_detail = "Too many uploads are waiting at this school; try again later."
    default_code = "public_upload_budget_exhausted"


def assert_public_upload_budget(tenant_id: uuid.UUID, *, adding: int) -> None:
    """Refuse an anonymous upload that would take the school's pending public bytes past
    ``PUBLIC_UPLOAD_PENDING_BYTES_PER_SCHOOL``.

    Counts live ``pending`` files of public-uploadable purposes with no creator; staff uploads
    of the same purpose are not counted. The count and the insert serialise on a per-school
    advisory lock, taken after any row lock the caller holds and before the quota's own.
    """
    advisory_xact_lock(AdvisoryLockNamespace.PUBLIC_UPLOADS, tenant_id)
    purposes = [spec.key for spec in upload_purposes.all() if spec.public_uploadable]
    held = (
        File.objects.filter(
            tenant_id=tenant_id,
            status=FileStatus.PENDING,
            deleted_at__isnull=True,
            created_by__isnull=True,
            purpose__in=purposes,
        ).aggregate(total=Sum("size_bytes"))["total"]
        or 0
    )
    if held + adding > settings.PUBLIC_UPLOAD_PENDING_BYTES_PER_SCHOOL:
        raise PublicUploadBudgetExhausted


def assert_upload_allowed(*, purpose: str, mime_type: str, size_bytes: int) -> None:
    """Check a client-driven upload against the purpose its module declared.

    The registry (core/files/purposes.py), not a settings dict: a purpose used by
    a module but declared nowhere is a deploy bug that used to surface only as a
    422 on a real user's upload.
    """
    spec = upload_purposes.get(purpose)
    if spec is None:
        raise DomainRuleViolation({"purpose": f"Unknown upload purpose '{purpose}'."})

    if mime_type not in spec.mime_types:
        raise DomainRuleViolation(
            {"mime_type": f"'{mime_type}' is not allowed for '{purpose}' uploads."}
        )
    if size_bytes > spec.max_size_bytes:
        raise DomainRuleViolation(
            {"size_bytes": f"File exceeds the {spec.max_size_bytes}-byte limit for '{purpose}'."}
        )


def assert_portal_may_upload(*, purpose: str) -> None:
    """A guardian or student may only request a purpose its module opened to the portal.

    An unknown purpose is left to `assert_upload_allowed`, which names it.
    """
    spec = upload_purposes.get(purpose)
    if spec is not None and not spec.portal_uploadable:
        raise DomainRuleViolation({"purpose": f"'{purpose}' cannot be uploaded from the portal."})


def assert_file_usable(
    *,
    file: File,
    purpose: str,
    uploaded_by: uuid.UUID | None = None,
    field: str = "non_field",
) -> File:
    """Check a resolved File instance matches the caller's intended purpose and is ready.

    ``uploaded_by`` limits the caller to a file they uploaded themselves. Pass it unless
    every file of ``purpose`` is one the caller may read anyway: ``None`` accepts any
    user's upload of the purpose, so attaching it can expose someone else's document
    (lesson L142). ``field`` names the request field the error lands on.

    Tenant scoping and existence are already handled by the serializer's `_fk()`
    field (a `PrimaryKeyRelatedField` bound to the tenant-scoped manager) before
    this ever runs — what that field cannot express is "and it's the right kind
    of file, and the upload actually finished".
    """
    if uploaded_by is not None and file.created_by != uploaded_by:
        raise DomainRuleViolation({field: "You can only attach a file you uploaded yourself."})
    if file.purpose != purpose:
        raise DomainRuleViolation(
            {field: f"This file was uploaded for '{file.purpose}', not '{purpose}'."}
        )
    if file.status != FileStatus.READY:
        raise DomainRuleViolation({field: "This file's upload has not been confirmed yet."})
    return file


@transaction.atomic
def create_upload(
    *,
    tenant_id: uuid.UUID,
    purpose: str,
    original_name: str,
    mime_type: str,
    size_bytes: int,
    actor_id: uuid.UUID | None,
    presign: Literal["put", "post"] = "put",
) -> tuple[File, dict]:
    """Create the pending File row and return it with the presigned upload details.

    ``actor_id=None`` is an owner with no user account (an applicant), allowed only for a
    ``public_uploadable`` purpose. ``presign="post"`` returns an S3 POST policy pinned to the
    exact declared size instead of a PUT URL (ADR-0043).
    """
    assert_upload_allowed(purpose=purpose, mime_type=mime_type, size_bytes=size_bytes)
    spec = upload_purposes.get(purpose)
    if actor_id is None and not (spec and spec.public_uploadable):
        # The caller's wiring is wrong, so this is not a client error.
        raise ImproperlyConfigured(f"Upload purpose '{purpose}' is not public_uploadable.")
    if actor_id is None:
        # Before the quota: anonymous pending bytes must not be able to use up the staff's room.
        assert_public_upload_budget(tenant_id, adding=size_bytes)
    # A pending upload counts toward storage, so the quota is checked before the row exists.
    check_quota(tenant_id, "storage_gb", adding=size_bytes)

    storage_key = storage_key_for(tenant_id=tenant_id, purpose=purpose, original_name=original_name)
    file = File.objects.create(
        tenant_id=tenant_id,
        storage_key=storage_key,
        original_name=original_name,
        mime_type=mime_type,
        size_bytes=size_bytes,
        purpose=purpose,
        status=FileStatus.PENDING,
        created_by=actor_id,
        updated_by=actor_id,
    )

    if presign == "post":
        post = get_presigner().presign_post(
            storage_key=storage_key, mime_type=mime_type, size_bytes=size_bytes
        )
        return file, {
            "upload_url": post.upload_url,
            "fields": post.fields,
            "expires_at": post.expires_at.isoformat(),
        }

    presigned = get_presigner().presign_upload(storage_key=storage_key, mime_type=mime_type)
    return file, {
        "upload_url": presigned.upload_url,
        "upload_method": presigned.upload_method,
        "headers": presigned.headers,
        "expires_at": presigned.expires_at,
    }


@transaction.atomic
def confirm_upload(*, file: File, actor_id: uuid.UUID | None) -> File:
    """Verify the object actually landed in storage, then flip pending -> ready.

    AV scanning is not wired up (no scanner in the stack yet — see the model's
    ``av_scanned_at`` docstring), so ``quarantined`` is unreachable today; this
    is the honest state of api-architecture.md §11's "type/size whitelist, AV
    scan" requirement, not a silent skip.
    """
    if file.status != FileStatus.PENDING:
        raise Conflict(f"File is already {file.status}.")

    presigner = get_presigner()
    found = presigner.head(storage_key=file.storage_key)
    if found is None:
        raise DomainRuleViolation(
            {"non_field": "The upload has not completed — nothing found at that storage key yet."}
        )
    # NullPresigner never talks to real storage — see its docstring, it always
    # reports {"size_bytes": 0} regardless of what (if anything) was uploaded — so
    # the mismatch check below is meaningless against it and must be skipped
    # explicitly, by presigner identity, not by treating every reported 0 as "no
    # real check happened": a real S3-backed zero-byte upload has to fail this check
    # like any other mismatch, not be waved through.
    if not isinstance(presigner, NullPresigner) and found["size_bytes"] != file.size_bytes:
        raise DomainRuleViolation(
            {
                "non_field": (
                    f"Uploaded size ({found['size_bytes']}) does not match the declared "
                    f"size ({file.size_bytes})."
                )
            }
        )

    # Conditional write: the pending sweep soft-deletes a row but leaves it ``pending``, so an
    # unconditional save from an instance loaded before the sweep would revive a File whose
    # object is already gone. Only a live, still-pending row may become ready.
    now = timezone.now()
    flipped = (
        File.objects.alive()
        .filter(pk=file.pk, status=FileStatus.PENDING)
        .update(status=FileStatus.READY, updated_by=actor_id, updated_at=now)
    )
    if not flipped:
        raise Conflict("The upload expired or was already confirmed.")
    file.status = FileStatus.READY
    file.updated_by = actor_id
    file.updated_at = now
    return file


def set_visibility(file: File, visibility: str) -> None:
    """Set `file.visibility`, writing only when it changes."""
    if visibility not in FileVisibility.values:
        raise ValueError(f"Unknown file visibility '{visibility}'.")
    if file.visibility == visibility:
        return
    file.visibility = visibility
    file.save(update_fields=["visibility", "updated_at"])


def get_download_url(file: File) -> str:
    return get_presigner().presign_download(
        storage_key=file.storage_key,
        content_disposition=content_disposition_header(True, file.original_name),
    )


def servable_file(file: File | None) -> File | None:
    """``file`` if it may be handed out at all (present, ``ready``, not soft-deleted), else None.

    The one check every signed link makes first. It reads ``deleted_at`` itself, because
    ``select_related`` joins a soft-deleted row regardless of the default manager. Returns the
    file rather than a bool so a caller holding an optional relation gets a narrowed ``File``.
    """
    if file is None or file.status != FileStatus.READY or file.deleted_at is not None:
        return None
    return file


def openly_servable_file(file: File | None) -> File | None:
    """``servable_file``, minus module-gated purposes: the files ``/files`` itself would sign.

    For a route that signs a file whose id a client chose (lesson L29).
    """
    file = servable_file(file)
    if file is None or file.purpose in upload_purposes.module_gated_keys():
        return None
    return file


def get_display_url(file: File) -> str | None:
    """A link for rendering the file inline (an avatar), or ``None`` if it must not show."""
    if servable_file(file) is None:
        return None
    ttl = settings.FILE_DISPLAY_URL_TTL_SECONDS
    return get_presigner().presign_download(
        storage_key=file.storage_key,
        expires_in=ttl,
        cache_control=f"private, max-age={ttl}",
    )


def create_ready_file(
    *,
    tenant_id: uuid.UUID,
    purpose: str,
    original_name: str,
    mime_type: str,
    data: bytes | IO[bytes],
    actor_id: uuid.UUID | None,
) -> File:
    """Register a server-generated file (a background job's export/report/PDF).

    ``data`` is the bytes, or a seekable file object streamed to storage (an archive too
    big to hold in memory); its size is read from the stream's end.

    ``actor_id`` is ``None`` for system work with no user behind it, e.g. the receipt
    for a payment a gateway callback confirmed.

    Skips pending -> confirm entirely: the caller already has the bytes in
    hand (there is no client upload to wait for), so this writes them straight
    to storage and creates the row `ready`. Never used for a client-driven
    upload — that always stays the two-step flow in `create_upload`.

    Its own `tenant_atomic`, not a bare `@transaction.atomic`: this is called
    from Celery tasks (core.tenancy.tasks.TenantAwareTask's docstring explains
    why those don't hold one open transaction for their whole body), so the
    tenant GUC needs re-applying here rather than assumed already set.
    """
    storage_key = storage_key_for(tenant_id=tenant_id, purpose=purpose, original_name=original_name)
    if isinstance(data, bytes):
        size_bytes = len(data)
    else:
        size_bytes = data.seek(0, io.SEEK_END)
        data.seek(0)
    get_presigner().put(storage_key=storage_key, data=data, content_type=mime_type)

    with tenant_atomic(tenant_id):
        return File.objects.create(
            tenant_id=tenant_id,
            storage_key=storage_key,
            original_name=original_name,
            mime_type=mime_type,
            size_bytes=size_bytes,
            purpose=purpose,
            status=FileStatus.READY,
            created_by=actor_id,
            updated_by=actor_id,
        )


def copy_file(*, source: File, purpose: str, actor_id: uuid.UUID | None) -> File:
    """Copy a ready file to a new key under another purpose, as a new ``ready`` row.

    For a record that takes over a file another record owns (an applicant's document
    becoming the student's). Storage copies the object server-side; the source row and
    object are left as they are. Its own ``tenant_atomic`` for the reason
    ``create_ready_file`` gives. It deletes its copy only if its own insert fails, so a caller
    whose outer transaction can roll back must clean up the copied keys itself.
    """
    if servable_file(source) is None:
        raise ValueError(f"File {source.pk} is not ready, so it cannot be copied.")
    assert_upload_allowed(purpose=purpose, mime_type=source.mime_type, size_bytes=source.size_bytes)
    storage_key = storage_key_for(
        tenant_id=source.tenant_id, purpose=purpose, original_name=source.original_name
    )
    presigner = get_presigner()
    presigner.copy(source_key=source.storage_key, storage_key=storage_key)

    try:
        with tenant_atomic(source.tenant_id):
            return File.objects.create(
                tenant_id=source.tenant_id,
                storage_key=storage_key,
                original_name=source.original_name,
                mime_type=source.mime_type,
                size_bytes=source.size_bytes,
                checksum=source.checksum,
                purpose=purpose,
                status=FileStatus.READY,
                created_by=actor_id,
                updated_by=actor_id,
            )
    except Exception:
        # No row will ever point at the copy, so nothing else would remove it.
        presigner.delete(storage_key=storage_key)
        raise


def delete_stored_file(*, tenant_id: uuid.UUID, file_id: uuid.UUID, storage_key: str) -> bool:
    """Soft-delete a server-made file and delete its object; False when it was already deleted.

    Both in one transaction: when storage refuses, the row stays alive and a later call retries.
    """
    with tenant_atomic(tenant_id):
        now = timezone.now()
        deleted = File.objects.alive().filter(pk=file_id).update(deleted_at=now, updated_at=now)
        if deleted:
            get_presigner().delete(storage_key=storage_key)
    return bool(deleted)


def discard_copies(storage_keys: list[str]) -> None:
    """Delete objects ``copy_file`` made for a caller whose transaction is rolling back.

    Best effort: a failed delete is logged, never raised, so the caller's own error is
    the one that surfaces.
    """
    presigner = get_presigner()
    for key in storage_keys:
        try:
            presigner.delete(storage_key=key)
        except Exception:
            logger.exception("Could not delete the copied object %s", key)
