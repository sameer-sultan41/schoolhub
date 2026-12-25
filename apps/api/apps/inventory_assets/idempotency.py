"""The `Idempotency-Key` header of the endpoints that move stock.

The row that guards against a repeat stores the key: the movement, or the purchase receipt.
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


def request_key(request: Request) -> str:
    key = (request.headers.get("Idempotency-Key") or "").strip()
    if not key:
        raise ValidationError({"idempotency_key": "An Idempotency-Key header is required."})
    if len(key) > MAX_KEY_LENGTH:
        raise ValidationError(
            {"idempotency_key": f"Use a key of at most {MAX_KEY_LENGTH} characters."}
        )
    return key
