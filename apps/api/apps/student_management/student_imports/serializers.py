"""The upload form of `POST /student-imports`."""

from __future__ import annotations

from typing import Any

from django.db import models
from django.db.models import QuerySet
from rest_framework import serializers

from apps.school_organization.models import AcademicSession
from apps.school_organization.services import LOCKED_SESSION_STATES, assert_session_writable
from apps.student_management.student_imports.rows import DateFormat

UNKNOWN_SESSION = "This academic year does not exist."
NO_CURRENT_SESSION = "The school has no current academic year. Choose which one to use."


class ImportMode(models.TextChoices):
    CHECK = "check", "Check the file and change nothing"
    SAVE = "save", "Import the file"


class StudentImportRequestSerializer(serializers.Serializer):
    """The file goes into the job's payload, not through core.files: it is read once and removed."""

    file = serializers.FileField()
    mode = serializers.ChoiceField(choices=ImportMode.choices, default=ImportMode.SAVE)
    academic_session_id = serializers.UUIDField(
        required=False,
        help_text="The year to enrol into. Default: the current one, or the only open one.",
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
        sessions = AcademicSession.objects.alive()
        if session_id:
            session = sessions.filter(pk=session_id).first()
        else:
            session = sessions.filter(is_current=True).first() or self._only_open(sessions)
        if session is None:
            issue = UNKNOWN_SESSION if session_id else NO_CURRENT_SESSION
            raise serializers.ValidationError({"academic_session_id": issue})
        assert_session_writable(session)
        return session

    @staticmethod
    def _only_open(sessions: QuerySet[AcademicSession]) -> AcademicSession | None:
        """A new school imports its students before it activates its first year."""
        candidates = list(sessions.exclude(status__in=LOCKED_SESSION_STATES)[:2])
        return candidates[0] if len(candidates) == 1 else None
