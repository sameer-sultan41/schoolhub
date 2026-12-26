"""Telling one constraint's violation from any other integrity error."""

from __future__ import annotations

import psycopg
from django.db import IntegrityError


def violates(error: IntegrityError, constraint: str) -> bool:
    cause = error.__cause__
    return isinstance(cause, psycopg.Error) and cause.diag.constraint_name == constraint
