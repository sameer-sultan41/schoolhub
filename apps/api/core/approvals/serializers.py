"""The request and response shape of one approval chain step."""

from __future__ import annotations

from rest_framework import serializers

from core.approvals.chain import StepKind


# No docstring: it would become the schema component's description.
class ChainStepSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=StepKind.choices)
    role_id = serializers.UUIDField(required=False)
