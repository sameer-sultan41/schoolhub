# User guides

Step-by-step guides for the people who use SchoolHub, one per role, in English (`en/`) and Urdu (`ur/`).
They describe only what the pilot journey (`e2e/tests/live/pilot-school-journey.spec.ts`) does on the real
stack. The Urdu text is a draft until a fluent speaker has checked it.

| Guide            | For                                                                           |
| ---------------- | ----------------------------------------------------------------------------- |
| `owner.md`       | The school owner or administrator: setup, staff, students, parent invitations |
| `teacher.md`     | A class teacher who also enters marks                                         |
| `exam-office.md` | Exam staff, and the principal who approves results                            |
| `accountant.md`  | The accountant: monthly invoices and the fee counter                          |
| `parent.md`      | Parents, on a phone                                                           |

## Writing one

- A changed screen updates its guide, in both languages, in the same pull request.
- `{{shot:teacher-03-mark-absent}}` on its own line is the picture for that step. The journey takes it, and
  pictures are not committed.
- `{{attendance.register.submit}}` is the wording of that key in `apps/dashboard/messages/`, so a renamed
  button changes the guide too. `{{onboarding.goLive.activate name="2026-27"}}` fills a placeholder.
- The sidebar and parts of the Staff screen are English in both languages, so their names are typed out.
- `page.json` in each folder holds the words around the guides: titles, the first page and the draft notice.
- Both languages have the same steps with the same pictures, in the same order.

`pnpm --filter @schoolhub/e2e guides:check` checks all of this, and `frontend.yml` runs it.

## Building the pages and PDFs

1. Run the `e2e-live` workflow with `capture_guide` on, and download its `guide-shots` artifact.
2. Run the builder, which writes `index.html`, a page per guide and language, and a PDF of each:

   ```bash
   pnpm --filter @schoolhub/e2e guides:build --shots <guide-shots folder> --out <output folder>
   ```

3. Look at every picture before you share anything. They must show invented people only.

Why it works this way: [ADR-0075](../decisions/0075-user-guides-from-the-pilot-journey.md).
