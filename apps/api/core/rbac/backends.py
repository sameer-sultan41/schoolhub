"""Authentication backend.

Two things make this non-default. Students are often issued a school username
rather than an email, so one identifier field must resolve against either. And an
email is unique only *within* a tenant — the same parent may hold accounts at two
schools (see multi-tenancy.md §1) — so an identifier can legitimately match more
than one account and the backend has to say which school it means.
"""

from __future__ import annotations

import uuid

from django.contrib.auth.backends import ModelBackend
from django.contrib.auth.hashers import make_password, verify_password
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from core.audit.services import record_security_event
from core.rbac import password_lockout
from core.rbac.models import User


class AmbiguousPrincipal(Exception):
    """The credentials are valid at more than one school, so the caller must choose.

    Raised only after the password has already matched, so it reveals nothing to
    someone who does not hold the credentials.
    """


class IdentifierBackend(ModelBackend):
    """Authenticate against email or school-issued username, scoped to a tenant."""

    def authenticate(
        self,
        request,
        username=None,
        password=None,
        tenant_slug: str | None = None,
        **kwargs,
    ):
        identifier = username or kwargs.get("identifier")
        if not identifier or not password:
            return None

        candidates = User.objects.filter(
            Q(email__iexact=identifier) | Q(username=identifier),
            deleted_at__isnull=True,
        ).order_by("pk")

        if tenant_slug:
            candidates = candidates.filter(tenant__slug=tenant_slug)

        # A refusal costs the same number of password hashes for a locked account, an open one and
        # an unknown address. `User.check_password` would also save an upgraded hash, and so lock
        # rows one by one; the upgrade waits until `_settle` has locked them in order.
        hashes: dict[uuid.UUID, str] = {}
        matched: set[uuid.UUID] = set()
        outdated: set[uuid.UUID] = set()
        for user in candidates:
            hashes[user.pk] = user.password
            is_correct, must_update = verify_password(password, user.password)
            if is_correct:
                matched.add(user.pk)
                if must_update:
                    outdated.add(user.pk)
        if not hashes:
            User().set_password(password)
            return None

        with transaction.atomic():
            holders = self._settle(request, hashes, matched)
            if len(holders) == 1 and holders[0].pk in outdated:
                # Django's own upgrade to the current hasher, on a row already locked.
                holders[0].password = make_password(password)
                holders[0].save(update_fields=["password"])
        if len(holders) > 1:
            raise AmbiguousPrincipal("These credentials are valid at more than one school.")
        return holders[0] if holders else None

    def _settle(self, request, hashes: dict[uuid.UUID, str], matched: set[uuid.UUID]) -> list[User]:
        """Who the password signs in, decided on the locked rows; several means "which school?".

        Runs in the caller's transaction, which keeps the rows locked. A lock may have started, or
        the password changed, since the hashing: a locked account is refused, and an account whose
        hash changed is neither accepted nor counted.
        """
        rows = (
            User.objects.filter(pk__in=list(hashes))
            .select_related("tenant")
            .order_by("pk")
            .select_for_update(of=("self",), no_key=True)
        )
        current = [
            user
            for user in rows
            if user.password == hashes[user.pk] and self.user_can_authenticate(user)
        ]
        now = timezone.now()

        if not matched:
            for user in current:
                if password_lockout.is_locked(user, now):
                    continue
                if password_lockout.record_failure(user, now):
                    record_security_event(
                        request, "auth.password.locked", tenant=user.tenant, user_id=str(user.pk)
                    )
            return []

        holders = [user for user in current if user.pk in matched]
        if len(holders) == 1:
            if password_lockout.is_locked(holders[0], now):
                return []
            if holders[0].password_failed_attempts:
                password_lockout.clear(holders[0])
        return holders

    def user_can_authenticate(self, user) -> bool:
        return bool(user.is_active and user.deleted_at is None)
