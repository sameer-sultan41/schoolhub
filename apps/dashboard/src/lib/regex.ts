/**
 * Every regex pattern this app uses, named and documented once — the same reasoning as
 * ADR-0014's "no hardcoded values", applied to patterns instead of strings/numbers. A
 * bare `/\s+/` at a call site tells a reader nothing about what it's splitting or why;
 * `Regex.WHITESPACE` reads at the call site and still has one place to fix if it's wrong.
 */
export const Regex = {
  /** One or more whitespace chars — e.g. splitting a full name into words for initials. */
  WHITESPACE: /\s+/,
  /** A trailing `:<port>` on a hostname, e.g. the ":3000" in "demo.app.localhost:3000". */
  PORT_SUFFIX: /:\d+$/,
  /** One or more underscores — e.g. turning a snake_case value into display words.
   * Global: use with `replace`, not `test`. */
  UNDERSCORE: /_/g,
  /** A signed-URL timestamp in `YYYYMMDDTHHMMSSZ` form (AWS SigV4's `X-Amz-Date`). */
  SIGNED_AT_TIMESTAMP: /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/,
  /** A UUID in its canonical 8-4-4-4-12 hex form, any case — every record id the API uses. */
  UUID: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  /** A whole number from 1 up, with no sign, decimals or leading zeros — e.g. a page number. */
  POSITIVE_INTEGER: /^[1-9]\d*$/,
  /** A calendar date as the API and a date input write it, `YYYY-MM-DD`. */
  ISO_DATE: /^\d{4}-\d{2}-\d{2}$/,
  /** A website page's address: lowercase segments of letters, digits and single hyphens, joined
   * by `/` (mirrors `PAGE_SLUG_PATTERN`, `apps/api/apps/website_cms/constants.py`). */
  WEBSITE_PAGE_SLUG: /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/,
  /** A news, event or album slug: one lowercase segment of letters and digits joined by single
   * hyphens (`website_cms/constants.py::CONTENT_SLUG_PATTERN`). */
  WEBSITE_CONTENT_SLUG: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  /** A money amount as a `numeric(12,2)` column takes it: up to 10 whole digits and 2 decimals. */
  MONEY_AMOUNT: /^\d{1,10}(\.\d{1,2})?$/,
  /** A percentage from 0 to 100 with up to 2 decimals (`numeric(5,2)`). */
  PERCENT: /^(?:\d{1,2}(?:\.\d{1,2})?|100(?:\.0{1,2})?)$/,
  /** A plain decimal number, with an optional sign: "75", "-2.5". */
  SIGNED_DECIMAL: /^-?\d+(?:\.\d+)?$/,
  /** A number typed as an answer. At most 15 whole digits: a longer one would lose digits as a
   * JSON number. */
  NUMBER_ANSWER: /^-?\d{1,15}(?:\.\d+)?$/,
  /** The running number in a numbering pattern, `{seq}` or zero-padded `{seq:05d}`. */
  SEQUENCE_TOKEN: /\{seq(?::0\d+d)?\}/,
  /** A combining mark (an accent after NFKD), dropped from a slug. Global: use with `replace`. */
  COMBINING_MARKS: /\p{M}/gu,
  /** Every run of characters a slug cannot hold. Global: use with `replace`. */
  NON_SLUG_CHARACTERS: /[^a-z0-9]+/g,
  /** A hyphen at either end. Global: use with `replace`. */
  EDGE_HYPHENS: /^-+|-+$/g,
  /** A URL path separator, either slash — e.g. splitting a decoded path into its segments. */
  PATH_SEPARATOR: /[/\\]/,
  /** A colour as data stores it, `#RGB` or `#RRGGBB` — mirrors the API's `HEX_COLOR`
   * (`school_settings/serializers.py`). */
  HEX_COLOR: /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/,
  /** A time on the quarter hour, `07:30` (`schedules/serializers.py::ScheduleRunAtSerializer`). */
  QUARTER_HOUR: /^(?:[01]\d|2[0-3]):(?:00|15|30|45)$/,
  /** Letters only, e.g. an ISO 4217 currency code. */
  LETTERS: /^[A-Za-z]+$/,
  /** A whole number from 0 up, with no sign or decimals — e.g. a notice period in days. */
  NON_NEGATIVE_INTEGER: /^\d+$/,
  /** Days in whole or half steps, unsigned (`12`, `7.5`) — a leave quota or carry cap. */
  HALF_DAYS: /^\d+(?:\.[05])?$/,
  /** Days in whole or half steps, optionally negative (`-1.5`) — a balance adjustment. */
  SIGNED_HALF_DAYS: /^-?\d+(?:\.[05])?$/,
  /** A certificate template's code: lowercase letters and digits joined by single hyphens or
   * underscores (`certificates_documents/templates/serializers.py`). */
  CERTIFICATE_CODE: /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/,
  /** A merge field's placeholder in a template body, `{{student.full_name}}`, capturing its key.
   * Global: use with `matchAll`. */
  MERGE_PLACEHOLDER: /\{\{\s*([\w.]+)\s*\}\}/g,
  /** Where a nested API field name (`merge_fields[0].label`) steps below its top field. */
  FIELD_PATH_SEPARATOR: /[.[]/,
  /** A lowercase letter at the start, as a manual merge field's key must have. */
  STARTS_WITH_LETTER: /^[a-z]/,
  /** A latitude or longitude as a `numeric(9,6)` column takes it: signed, up to 6 decimals. */
  COORDINATE: /^-?\d{1,3}(?:\.\d{1,6})?$/,
  /** What separates numbers typed in one box: Latin or Urdu commas, and spaces. */
  NUMBER_LIST_SEPARATOR: /[,،\s]+/,
  /** A library number pattern: one `{seq:0Nd}` token, N from 1 to 9, and no other braces
   * (mirrors `is_valid_pattern`, `apps/api/apps/library/numbering.py`). */
  LIBRARY_NUMBER_PATTERN: /^[^{}]*\{seq:0[1-9]d\}[^{}]*$/,
} as const;
