"""Reset a school user's two-factor sign-in: ``reset_school_user_mfa --school ... --email ...``.

For a school whose only owner lost both their phone and their recovery codes: everyone else is
reset by a colleague (``POST /staff/{id}:reset-mfa``). It turns the factor off, ends every session
and emails the account holder. ``--unlock`` only lifts the lock too many wrong codes leave and
keeps the factor. Run it once the person's identity is confirmed outside SchoolHub (ADR-0085).
"""

from __future__ import annotations

from django.core.management.base import BaseCommand, CommandError

from core.rbac.management.mfa_recovery import reset_second_factor, unlock_second_factor
from core.rbac.models import User
from core.tenancy.models import Tenant


class Command(BaseCommand):
    help = "Turn off a school user's two-factor sign-in, or with --unlock only lift its lockout."

    def add_arguments(self, parser) -> None:
        parser.add_argument("--school", required=True, help="The school's slug.")
        parser.add_argument("--email", required=True)
        parser.add_argument(
            "--unlock", action="store_true", help="Only lift the lockout; the factor stays on."
        )

    def handle(self, *args, **options) -> None:
        user = self._user(options["school"].strip(), options["email"].strip())
        if options["unlock"]:
            unlock_second_factor(self, user)
            return
        if not user.mfa_enabled:
            raise CommandError(f"{user.email} does not have two-factor sign-in on.")
        reset_second_factor(
            self, user, next_sign_in="Their next sign-in needs only their password."
        )

    def _user(self, slug: str, email: str) -> User:
        tenant = Tenant.objects.filter(slug=slug).first()
        if tenant is None:
            raise CommandError(f"No school has the slug {slug}.")
        # `users` has no RLS, so the school is named here. Two addresses can differ only by case.
        matches = User.objects.filter(
            tenant_id=tenant.pk, email__iexact=email, deleted_at__isnull=True
        )[:2]
        if len(matches) != 1:
            raise CommandError(f"{len(matches) or 'No'} accounts at {slug} have the email {email}.")
        return matches[0]
