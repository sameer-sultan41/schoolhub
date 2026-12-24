"""Object-storage presigning, abstracted behind a small protocol.

Two implementations: ``S3Presigner`` (real, boto3-backed — talks to MinIO in
local/CI compose and to S3 in prod, same API) and ``NullPresigner`` (returns
fake-but-well-shaped URLs, no network). ``get_presigner()`` picks one from
settings so the test suite and CI never need a real object store — see
``config/settings/test.py``.
"""

from __future__ import annotations

import datetime
import functools
import io
import re
import uuid
from dataclasses import dataclass
from typing import IO, Protocol

from django.conf import settings
from django.core.signals import setting_changed
from django.dispatch import receiver

UPLOAD_EXPIRY_SECONDS = 900
DOWNLOAD_EXPIRY_SECONDS = 300


@dataclass(frozen=True)
class PresignedUpload:
    upload_url: str
    upload_method: str
    headers: dict[str, str]
    expires_at: datetime.datetime


@dataclass(frozen=True)
class PresignedPost:
    """An S3 POST policy: the browser sends ``fields`` and then the file, as the last part."""

    upload_url: str
    fields: dict[str, str]
    expires_at: datetime.datetime


class Presigner(Protocol):
    def presign_upload(self, *, storage_key: str, mime_type: str) -> PresignedUpload: ...
    def presign_post(self, *, storage_key: str, mime_type: str, size_bytes: int) -> PresignedPost:
        """A POST policy pinned to the key, the type and exactly ``size_bytes`` (ADR-0043)."""
        ...

    def presign_download(
        self,
        *,
        storage_key: str,
        expires_in: int = DOWNLOAD_EXPIRY_SECONDS,
        cache_control: str | None = None,
        content_disposition: str | None = None,
    ) -> str: ...
    def head(self, *, storage_key: str) -> dict | None:
        """Return {"size_bytes": int} if the object exists, else None."""
        ...

    def put(self, *, storage_key: str, data: bytes | IO[bytes], content_type: str) -> None:
        """Write bytes directly — for server-generated content (exports, ID-card

        PDFs) that never goes through the two-step client-upload flow, so
        there is no presigned URL for a client to PUT to in the first place.
        A file object is streamed (multipart past the threshold), never read whole.
        """
        ...

    def copy(self, *, source_key: str, storage_key: str) -> None:
        """Copy an object to a new key inside the bucket, without the bytes passing through us."""
        ...

    def delete(self, *, storage_key: str) -> None:
        """Delete an object. A missing object is not an error."""
        ...

    def open(self, *, storage_key: str) -> IO[bytes]:
        """A readable stream of a stored object, for a server-side copy (a tenant export).

        Raises ``FileNotFoundError`` when no object has the key.
        """
        ...


_KEY_EXTENSION = re.compile(r"[a-z0-9]{1,10}")


def storage_key_for(*, tenant_id: uuid.UUID, purpose: str, original_name: str) -> str:
    """``tenants/{tenant_id}/{purpose}/{uuid}[.ext]``: the tenant prefix of multi-tenancy.md §3.

    Only a whitelisted extension comes from the client's name; the name itself stays in
    ``File.original_name``. A key ending in ``${filename}`` would turn a POST policy's exact
    key into a prefix (ADR-0043 point 1).
    """
    stem, _, extension = original_name.rpartition(".")
    extension = extension.lower()
    suffix = f".{extension}" if stem and _KEY_EXTENSION.fullmatch(extension) else ""
    return f"tenants/{tenant_id}/{purpose}/{uuid.uuid4().hex}{suffix}"


class NullPresigner:
    """No network calls — used whenever ``S3_ENDPOINT_URL`` is unset (tests, CI)."""

    def presign_upload(self, *, storage_key: str, mime_type: str) -> PresignedUpload:
        now = datetime.datetime.now(datetime.UTC)
        return PresignedUpload(
            upload_url=f"https://null-presigner.invalid/{storage_key}",
            upload_method="PUT",
            headers={"Content-Type": mime_type},
            expires_at=now + datetime.timedelta(seconds=UPLOAD_EXPIRY_SECONDS),
        )

    def presign_post(self, *, storage_key: str, mime_type: str, size_bytes: int) -> PresignedPost:
        now = datetime.datetime.now(datetime.UTC)
        return PresignedPost(
            upload_url="https://null-presigner.invalid/",
            fields={"key": storage_key, "Content-Type": mime_type},
            expires_at=now + datetime.timedelta(seconds=UPLOAD_EXPIRY_SECONDS),
        )

    def presign_download(
        self,
        *,
        storage_key: str,
        expires_in: int = DOWNLOAD_EXPIRY_SECONDS,
        cache_control: str | None = None,
        content_disposition: str | None = None,
    ) -> str:
        return f"https://null-presigner.invalid/{storage_key}"

    def head(self, *, storage_key: str) -> dict | None:
        # Nothing was ever really uploaded — services.confirm_upload has to be
        # able to run in tests regardless, so this always reports "found" at a
        # size the caller cannot have violated.
        return {"size_bytes": 0}

    def put(self, *, storage_key: str, data: bytes | IO[bytes], content_type: str) -> None:
        pass

    def copy(self, *, source_key: str, storage_key: str) -> None:
        pass

    def delete(self, *, storage_key: str) -> None:
        pass

    def open(self, *, storage_key: str) -> IO[bytes]:
        return io.BytesIO(b"")


class S3Presigner:
    """boto3-backed. Same behaviour against real S3 or a MinIO-compatible endpoint."""

    def __init__(self) -> None:
        self._client = self._build_client(settings.S3_ENDPOINT_URL)
        # Presigning is offline, so a client for the public host opens no connection. SigV4
        # signs the host, so rewriting the URL's host afterwards would break the signature.
        public_endpoint = settings.S3_PUBLIC_ENDPOINT_URL or settings.S3_ENDPOINT_URL
        self._signing_client = (
            self._client
            if public_endpoint == settings.S3_ENDPOINT_URL
            else self._build_client(public_endpoint)
        )
        self._bucket = settings.S3_BUCKET_NAME

    @staticmethod
    def _build_client(endpoint_url: str):
        import boto3
        from botocore.config import Config

        return boto3.client(
            "s3",
            endpoint_url=endpoint_url,
            aws_access_key_id=settings.AWS_ACCESS_KEY_ID,
            aws_secret_access_key=settings.AWS_SECRET_ACCESS_KEY,
            region_name=settings.S3_REGION_NAME,
            # AWS S3 buckets created since 2020 accept only SigV4; MinIO accepts both.
            config=Config(signature_version="s3v4"),
        )

    def presign_upload(self, *, storage_key: str, mime_type: str) -> PresignedUpload:
        now = datetime.datetime.now(datetime.UTC)
        url = self._signing_client.generate_presigned_url(
            "put_object",
            Params={"Bucket": self._bucket, "Key": storage_key, "ContentType": mime_type},
            ExpiresIn=UPLOAD_EXPIRY_SECONDS,
        )
        return PresignedUpload(
            upload_url=url,
            upload_method="PUT",
            headers={"Content-Type": mime_type},
            expires_at=now + datetime.timedelta(seconds=UPLOAD_EXPIRY_SECONDS),
        )

    def presign_post(self, *, storage_key: str, mime_type: str, size_bytes: int) -> PresignedPost:
        if "${" in storage_key:
            # boto3 would sign `starts-with $key` instead of the exact key.
            raise ValueError(f"A POST policy key cannot hold a template variable: {storage_key}")
        now = datetime.datetime.now(datetime.UTC)
        # The exact declared size, which confirm_upload also checks, so a larger object cannot
        # replace the file after :confirm. A field in `Fields` must also be a condition.
        post = self._signing_client.generate_presigned_post(
            self._bucket,
            storage_key,
            Fields={"Content-Type": mime_type},
            Conditions=[
                {"key": storage_key},
                ["content-length-range", size_bytes, size_bytes],
                {"Content-Type": mime_type},
            ],
            ExpiresIn=UPLOAD_EXPIRY_SECONDS,
        )
        return PresignedPost(
            upload_url=post["url"],
            fields=post["fields"],
            expires_at=now + datetime.timedelta(seconds=UPLOAD_EXPIRY_SECONDS),
        )

    def presign_download(
        self,
        *,
        storage_key: str,
        expires_in: int = DOWNLOAD_EXPIRY_SECONDS,
        cache_control: str | None = None,
        content_disposition: str | None = None,
    ) -> str:
        params = {"Bucket": self._bucket, "Key": storage_key}
        if cache_control:
            # Storage echoes this back as the response's Cache-Control header.
            params["ResponseCacheControl"] = cache_control
        if content_disposition:
            # Storage echoes this back as the response's Content-Disposition header —
            # forces a real save-as/download dialog regardless of the file's mime type,
            # instead of a browser opening a PDF/image inline and replacing the current tab.
            params["ResponseContentDisposition"] = content_disposition
        return self._signing_client.generate_presigned_url(
            "get_object", Params=params, ExpiresIn=expires_in
        )

    def head(self, *, storage_key: str) -> dict | None:
        from botocore.exceptions import ClientError

        try:
            response = self._client.head_object(Bucket=self._bucket, Key=storage_key)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in {"404", "NoSuchKey"}:
                return None
            raise
        return {"size_bytes": response["ContentLength"]}

    def put(self, *, storage_key: str, data: bytes | IO[bytes], content_type: str) -> None:
        if isinstance(data, bytes):
            self._client.put_object(
                Bucket=self._bucket, Key=storage_key, Body=data, ContentType=content_type
            )
            return
        # boto3's managed transfer: multipart past its threshold, so an archive of any size
        # streams from disk instead of being held in memory.
        self._client.upload_fileobj(
            data, self._bucket, storage_key, ExtraArgs={"ContentType": content_type}
        )

    def copy(self, *, source_key: str, storage_key: str) -> None:
        # CopyObject keeps the source's Content-Type; upload purposes stay far under its 5 GB cap.
        self._client.copy_object(
            Bucket=self._bucket,
            Key=storage_key,
            CopySource={"Bucket": self._bucket, "Key": source_key},
        )

    def delete(self, *, storage_key: str) -> None:
        # S3 answers 204 for a key that does not exist, so a repeated delete is harmless.
        self._client.delete_object(Bucket=self._bucket, Key=storage_key)

    def open(self, *, storage_key: str) -> IO[bytes]:
        from botocore.exceptions import ClientError

        try:
            return self._client.get_object(Bucket=self._bucket, Key=storage_key)["Body"]
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in {"404", "NoSuchKey"}:
                raise FileNotFoundError(storage_key) from exc
            raise


_STORAGE_SETTINGS = frozenset(
    {
        "S3_ENDPOINT_URL",
        "S3_PUBLIC_ENDPOINT_URL",
        "S3_BUCKET_NAME",
        "S3_REGION_NAME",
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
    }
)


@functools.cache
def get_presigner() -> Presigner:
    """One per process: building boto3 clients costs far more than signing, and a built
    client is safe to share across threads."""
    if settings.S3_ENDPOINT_URL:
        return S3Presigner()
    return NullPresigner()


@receiver(setting_changed)
def _reset_presigner(*, setting: str, **kwargs: object) -> None:
    if setting in _STORAGE_SETTINGS:
        get_presigner.cache_clear()
