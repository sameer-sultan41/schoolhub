"""Limits shared by the admissions services, serializers and public endpoints.

The form budget (D12) keeps a full application under the 8 KB body limit the WAF
enforces, so dev and prod refuse the same body with the same 413.
"""

from __future__ import annotations

from datetime import timedelta

FORM_SCHEMA_MAX_FIELDS = 30
FORM_SCHEMA_MAX_BYTES = 4096
FORM_DATA_MAX_BYTES = 5120
TEXT_ANSWER_MAX = 150
TEXTAREA_ANSWER_MAX = 500
PUBLIC_BODY_MAX_BYTES = 8192

# Offer reminders go out this many days before `offer_expires_at` (D9).
OFFER_REMINDER_DAYS = (3, 1)
# A single-use "email me my link" token stays valid this long (D5).
TRACKING_LINK_TTL = timedelta(minutes=15)

# Confirmed applicant uploads (D6).
MAX_UPLOADS_PER_TYPE = 3
MAX_UPLOADS_PER_APPLICATION = 20
