"""Security emails: invitation, password reset, password changed and two-factor changes.

These are the one exception to "every message goes through ``notify()``"
(notifications.md §3, ADR-0033):

- ``notify()`` persists the rendered body in ``Notification`` and ``DeliveryLog``, which
  delivery-log viewers can read. A body holding a sign-in link would hand those viewers
  the account.
- The templates are platform-only. They are never registered in
  ``core.notifications.templates.registry`` and never looked up through ``resolve()``, so
  a school cannot override the text of a security email, e.g. to send the link elsewhere.

Rendering reuses ``NotificationTemplate.render``: a literal ``{{ name }}`` substitution
over a declared variable set, so a missing variable fails loudly. The email adapter
escapes the HTML part.
"""

from __future__ import annotations

from core.notifications.adapters import RenderedMessage, get_adapter
from core.notifications.models import NotificationChannel
from core.notifications.templates import NotificationTemplate

# Worth another try in the send tasks: the mail server, DNS or the network was briefly
# unavailable. `OSError` covers all of them: `smtplib.SMTPException`, `ConnectionError`,
# `TimeoutError` and the socket DNS-lookup error are its subclasses. A permanent SMTP refusal is
# retried too, which costs three attempts before `send_failed`. Anything else (a template
# error, a bug) fails at once.
TRANSIENT_EMAIL_ERRORS: tuple[type[BaseException], ...] = (OSError,)
MAX_EMAIL_RETRIES = 3

INVITATION = NotificationTemplate(
    code="auth.invitation",
    channel=NotificationChannel.EMAIL,
    subject="You're invited to {{ school_name }} on SchoolHub",
    body=(
        "Hello {{ name }},\n\n"
        "{{ school_name }} has invited you to SchoolHub. Open this link to set your "
        "password and activate your account. It works once and expires in "
        "{{ expires_in_hours }} hours.\n\n"
        "{{ link }}\n\n"
        "If you weren't expecting this, you can ignore this email."
    ),
    variables=frozenset({"name", "school_name", "link", "expires_in_hours"}),
)

PASSWORD_RESET = NotificationTemplate(
    code="auth.password_reset",
    channel=NotificationChannel.EMAIL,
    subject="Reset your {{ school_name }} password",
    body=(
        "Hello {{ name }},\n\n"
        "Someone asked to reset the password for your {{ school_name }} account on "
        "SchoolHub. Open this link to choose a new one. It works once and expires in "
        "{{ expires_in_minutes }} minutes.\n\n"
        "{{ link }}\n\n"
        "If you didn't ask for this, you can ignore this email; your password stays "
        "the same."
    ),
    variables=frozenset({"name", "school_name", "link", "expires_in_minutes"}),
)

PASSWORD_CHANGED = NotificationTemplate(
    code="auth.password_changed",
    channel=NotificationChannel.EMAIL,
    subject="Your {{ school_name }} password was changed",
    body=(
        "Hello {{ name }},\n\n"
        "The password for your {{ school_name }} account on SchoolHub was just reset, "
        "and every device signed in to it has been signed out.\n\n"
        "If this wasn't you, contact your school straight away."
    ),
    variables=frozenset({"name", "school_name"}),
)

MFA_ENABLED = NotificationTemplate(
    code="auth.mfa_enabled",
    channel=NotificationChannel.EMAIL,
    subject="Two-step sign-in is on for your {{ school_name }} account",
    body=(
        "Hello {{ name }},\n\n"
        "Two-step sign-in was just turned on for your {{ school_name }} account on SchoolHub. "
        "Signing in now needs a code from your authenticator app as well as your password, and "
        "every other device has been signed out.\n\n"
        'If this wasn\'t you, reset your password straight away with "Forgot password" on the '
        "sign-in page. Then ask an owner of your school, or SchoolHub support, to reset two-step "
        "sign-in."
    ),
    variables=frozenset({"name", "school_name"}),
)

MFA_DISABLED = NotificationTemplate(
    code="auth.mfa_disabled",
    channel=NotificationChannel.EMAIL,
    subject="Two-step sign-in is off for your {{ school_name }} account",
    body=(
        "Hello {{ name }},\n\n"
        "Two-step sign-in was just turned off for your {{ school_name }} account on SchoolHub. "
        "Signing in now needs only your password.\n\n"
        'If this wasn\'t you, reset your password straight away with "Forgot password" on the '
        "sign-in page, then turn two-step sign-in on again."
    ),
    variables=frozenset({"name", "school_name"}),
)

MFA_RESET = NotificationTemplate(
    code="auth.mfa_reset",
    channel=NotificationChannel.EMAIL,
    subject="Two-step sign-in was reset for your {{ school_name }} account",
    body=(
        "Hello {{ name }},\n\n"
        "Someone who manages accounts reset two-step sign-in for your {{ school_name }} account "
        "on SchoolHub. It is off, every device has been signed out, and signing in now needs only "
        "your password. You can turn it on again from your account page.\n\n"
        'If you didn\'t ask for this, reset your password straight away with "Forgot password" '
        "on the sign-in page, then tell an owner of your school or SchoolHub support."
    ),
    variables=frozenset({"name", "school_name"}),
)


def send_auth_email(template: NotificationTemplate, *, to: str, context: dict[str, object]) -> None:
    """Render a platform security template and send it. Adapter errors propagate."""
    subject, body = template.render(context)
    get_adapter(NotificationChannel.EMAIL).send(
        RenderedMessage(
            channel=NotificationChannel.EMAIL,
            recipient_address=to,
            subject=subject,
            body=body,
            template_code=template.code,
        )
    )
