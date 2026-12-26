"""The upload form of `POST /student-imports`."""

from __future__ import annotations

from typing import Any

from django.db import models
from rest_framework import serializers

from apps.school_organization.models import AcademicSession
from apps.school_organization.services import assert_session_writable
from apps.student_management.student_imports.rows import DateFormat

UNKNOWN_SESSION = "This academic year does not exist."
NO_CURRENT_SESSION = "The school has no current academic year. Choose one."


class ImportMode(models.TextChoices):
    CHECK = "check", "Check the file and change nothing"
    SAVE = "save", "Import the file"


class StudentImportRequestSerializer(serializers.Serializer):
    """The file goes into the job's payload, not through core.files: it is read once and removed."""

    file = serializers.FileField()
    mode = serializers.ChoiceField(choices=ImportMode.choices, default=ImportMode.SAVE)
    academic_session_id = serializers.UUIDField(
        required=False, help_text="The academic year to enrol into. Default: the current one."
    )
    date_format = serializers.ChoiceField(
        choices=DateFormat.choices,
        default=DateFormat.ISO,
        help_text="How dates typed as text are written. Excel date cells are read either way.",
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs["mode"] == ImportMode.CHECK:
            attrs["academic_session"] = self._session(attrs.get("academic_session_id"))
        return attrs

    def _session(self, session_id: Any) -> AcademicSession:
        chosen = {"pk": session_id} if session_id else {"is_current": True}
        session = AcademicSession.objects.alive().filter(**chosen).first()
        if session is None:
            issue = UNKNOWN_SESSION if session_id else NO_CURRENT_SESSION
            raise serializers.ValidationError({"academic_session_id": issue})
        assert_session_writable(session)
        return session
