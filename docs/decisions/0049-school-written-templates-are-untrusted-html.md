# 0049. A certificate template is untrusted HTML: cleaned with nh3, filled by plain substitution, rendered without network access

- **Status:** Accepted
- **Date:** 2026-12-22
- **Enforced by:** `certificates_documents/templates/tests/test_sanitise.py`, `merge/tests/test_placeholders.py`, `rendering/tests/test_layout.py` and `test_images.py`, `templates/tests/test_preview.py` (who sees a signature), `templates/tests/test_css_limits.py` (style sizes), `registry/tests/test_pdfs.py` (the PDF job's time limit), and `templates/tests/test_endpoints.py` (nesting depth, and all six starters pass the same rules)

## Context

A school writes the body of its certificates as HTML, and the server turns it into a PDF with
WeasyPrint. The writer is staff at one school, but the renderer runs inside the platform, and the
result is an official document. A body could try to:

- make the server load a URL or a local file while it renders;
- run template code on the server;
- cover the serial number, or imitate a verified footer;
- exhaust the renderer's memory.

A merge value is untrusted too: a student's name may contain markup.

[ADR-0038](0038-website-content-blocks-and-schema-validated-sections.md) refused stored sanitised
HTML for the public website, because sanitiser bypasses recur, and stores blocks instead. A
certificate differs in three ways. Its output is a PDF, so a bypass has no visitor's browser to run
in. Its layout (tables, alignment, borders, fonts)
is the content, and a fixed set of blocks cannot express a school's existing letter. Its renderer
loads `data:` URIs only.

## Decision

1. **The body is cleaned with nh3 against an allow-list** of tags, attributes and CSS properties
   (`templates/sanitise.py`). Links, images, scripts, style elements and `id` attributes are
   removed. No allowed CSS property can load a URL or position an element. A cell span above 50 is
   dropped. A body whose tags nest more than 30 deep after cleaning is refused, because the PDF
   renderer is recursive; formatted text in a list in a table cell is about 10 deep. A table wider
   than 50 columns, spans included, is refused, because the renderer allocates every row at the
   width of the widest one.
2. **The body is cleaned when it is saved, and again when it is rendered.** The stored value is
   what the author gets back, and a row written around the API still cannot place its own markup.
3. **Placeholders are plain substitution.** `{{key}}` is replaced by the escaped value of a
   declared key. There are no expressions, filters or attribute lookups. A placeholder inside a
   tag is refused, because escaping for text is not enough there.
4. **Only declared fields may be used**, from a fixed catalogue or named `manual.<slug>`. The
   catalogue has no medical, religion or national-ID field.
5. **The server owns the rest of the page:** header, signatories, footer and watermark. Every
   value in them is escaped text, and every value used in CSS comes from a fixed map. The footer
   is painted in the page margin, over the body.
6. **Images reach the page as `data:` URIs only.** The server reads them by file id, checks the
   school, the upload purpose and the ready state, and takes the image type from the bytes.
7. **An issued document keeps its version.** Only a draft can be edited, so the text behind a
   certificate cannot change after it is issued.
8. **A stored signature image reaches only a caller who may edit templates.** It can be copied out
   of a PDF, so a preview for a caller without `certificates.template.update` prints a labelled
   placeholder of similar size. `document_html` takes `show_signatures` with no default, so each
   new caller has to decide.

9. **Sizes in a style are limited when a template is saved** (`templates/css_limits.py`). A font
   size may reach 72pt with nested sizes multiplied out, and a line height four times the font
   size. Width, padding, borders, letter spacing and vertical shift have their own limits. The
   check reads the cleaned body, which is the text that is stored and rendered. A size it cannot
   read, a CSS comment or a backslash is refused, so nothing passes by being unclear.
10. **The job that makes issued PDFs has a time limit**, `CERTIFICATE_RENDER_TIME_LIMIT_SECONDS`.
   At the soft limit it keeps the PDFs already stored and lists the certificates left, and each can
   be rendered on its own.

## Alternatives considered

- **Django templates for the body.** Rejected: a school could reach object attributes and template
  tags, which is server-side template injection.
- **Structured blocks, as in ADR-0038.** Rejected here: schools need their own letter layouts, and
  the output never reaches a browser as HTML.
- **Rely on the renderer's URL fetcher alone.** Rejected: it stops network access, but not a body
  that covers the footer or a merge value that adds markup.
- **bleach.** Rejected: it needs a second package to filter CSS. nh3, a binding to the Rust
  `ammonia` library, filters CSS properties itself.
- **Refuse a body with disallowed markup instead of cleaning it.** Rejected: text pasted from a
  word processor always carries some, and the author would have to remove it by hand.

- **Only a time limit on the render.** Rejected: the author would learn of the problem when a batch
  had already been issued. The size limits refuse it on save.

## Consequences

- An author may find a style missing after saving. The response returns the stored body, and
  `:preview` shows the page.
- Adding a CSS property to the allow-list needs a check that it cannot load a URL or move the body
  over the footer.
- nh3 filters CSS by property name, not by value, so a new property that takes a size needs an entry
  in `css_limits.py` too.
- The size limits keep pages within a constant factor of the text's length; they do not count pages.
  Large allowed values can still paint over the header or the signatories, but not over the
  footer, which is painted over the body. The time limit stops what the size limits let through.
- A version activated before the size limits is not checked again, so for it only the time limit
  applies. `:preview` renders in the request and is stopped by gunicorn's default 30-second worker
  timeout. See [`deferred-work.md`](../deferred-work.md), "certificates-documents".
- Tightening the allow-list changes how an existing version renders, because the body is cleaned
  again at render time. Issued PDFs are stored files and do not change.
