"""The `Idempotency-Key` header: required where stock moves, optional on a report export.

The row that guards against a repeat stores the key: the movement, the purchase receipt or the job.
"""

from __future__ import annotations

from drf_spectacular.utils import OpenApiParameter
from rest_framework.exceptions import ValidationError
from rest_framework.request import Request

MAX_KEY_LENGTH = 64

IDEMPOTENCY_KEY = OpenApiParameter(
    name="Idempotency-Key",
    type=str,
    location=OpenApiParameter.HEADER,
    required=True,
    description="A retry with the same key and body returns the first answer and posts nothing.",
)

OPTIONAL_IDEMPOTENCY_KEY = OpenApiParameter(
    name="Idempotency-Key",
    type=str,
    location=OpenApiParameter.HEADER,
    required=False,
    description=(
        f"At most {MAX_KEY_LENGTH} characters. A key that was used before is refused with 409; "
        "a blank one counts as none."
    ),
)


def request_key(request: Request) -> str:
    key = optional_request_key(request)
    if key is None:
        raise ValidationError({"idempotency_key": "An Idempotency-Key header is required."})
    return key


def optional_request_key(request: Request) -> str | None:
    """The key without surrounding spaces, or None when it is missing or blank."""
    key = (request.headers.get("Idempotency-Key") or "").strip()
    if len(key) > MAX_KEY_LENGTH:
        raise ValidationError(
            {"idempotency_key": f"Use a key of at most {MAX_KEY_LENGTH} characters."}
        )
    return key or None
