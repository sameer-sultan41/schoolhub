import { expect, test } from "@/fixtures";
import { buildUser, ORG_IDS, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import {
  bookTitleAskModule,
  buildBookCategory,
  buildBookCopy,
  buildBookTitle,
  buildCampus,
  buildStockAudit,
  copyLabelsModule,
  jobsModule,
  libraryModule,
  overdueReportModule,
  schoolOrganizationModule,
  stockAuditsModule,
  UNKNOWN_CODE,
  type LibraryOptions,
} from "@/mocks";

/**
 * Merging, labels, the AI search, stock audits and reports against a stubbed API: the right
 * request goes out and the answer reaches the user. The rules behind the answers are the API's
 * own suite's job (`apps/api/apps/library/`).
 */

const LIBRARIAN_PERMISSIONS = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "school.campus.view",
  "library.book.view",
  "library.book.update",
  "library.book.export",
  "library.catalogue.query",
  "library.stock-audit.view",
  "library.stock-audit.create",
  "library.stock-audit.update",
] as const;

const PHONE = { width: 390, height: 800 };
const MAIN_CAMPUS = { id: ORG_IDS.mainCampus, name: "Main Campus" };

const modules = (options: LibraryOptions) => [
  schoolOrganizationModule({ campuses: [buildCampus(MAIN_CAMPUS)], houses: [] }),
  libraryModule({ campuses: [MAIN_CAMPUS], ...options }),
];

test.describe("library operations for a librarian", () => {
  test.use({ authUser: buildUser({ permissions: [...LIBRARIAN_PERMISSIONS] }) });

  test("on a phone, a duplicate title is merged into the one to keep", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    libraryPage,
  }) => {
    const duplicate = buildBookTitle({ title: "Emma (old)", isbn: "" });
    const emma = buildBookTitle({ title: "Emma" });
    mockApi.use(
      ...modules({
        titles: [duplicate, emma],
        copies: [
          buildBookCopy({ book_title_id: duplicate.id, accession_no: "ACC-000001" }),
          buildBookCopy({ book_title_id: emma.id, accession_no: "ACC-000002" }),
        ],
      }),
    );
    await page.setViewportSize(PHONE);
    await libraryPage.goto();

    await libraryPage.button("Emma (old)").click();
    await libraryPage
      .dialog("Emma (old)")
      .getByRole("button", { name: "Merge into another title", exact: true })
      .click();
    const merge = libraryPage.dialog("Merge duplicate title");
    await merge.getByRole("button", { name: "Choose the title to keep" }).click();
    await page.getByRole("button", { name: /^Emma\s*Jane Austen/ }).click();
    await expect(merge.getByText("This can't be undone.")).toBeVisible();
    await merge.getByRole("button", { name: "Merge titles", exact: true }).click();

    const kept = libraryPage.dialog("Emma");
    await expect(kept.getByText("2 of 2 available")).toBeVisible();
    await expect(kept.getByText("ACC-000001")).toBeVisible();
  });

  test("picked copies print as a label sheet", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    libraryPage,
  }) => {
    const title = buildBookTitle();
    const copy = buildBookCopy({ book_title_id: title.id });
    const jobId = uuid();
    const downloadUrl = "https://storage.e2e.test/objects/library-labels.pdf";
    const requests: unknown[] = [];
    mockApi.use(
      ...modules({ titles: [title], copies: [copy] }),
      copyLabelsModule({ jobId, downloadUrl, requests }),
      jobsModule({
        jobs: {
          [jobId]: [
            {
              status: "succeeded",
              progress: 100,
              result: { result_file_id: "file-labels", count: 1 },
            },
          ],
        },
      }),
    );
    await page.route(downloadUrl, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/pdf",
        headers: { "content-disposition": 'attachment; filename="library-labels.pdf"' },
        body: "%PDF-1.7",
      }),
    );
    await libraryPage.goto();
    await libraryPage.button("Pride and Prejudice").click();
    const sheet = libraryPage.dialog("Pride and Prejudice");
    await sheet.getByRole("checkbox", { name: "Pick copy ACC-000001 for a label" }).click();

    const download = page.waitForEvent("download");
    await sheet.getByRole("button", { name: "Print labels", exact: true }).click();

    expect((await download).url()).toBe(downloadUrl);
    expect(requests).toEqual([{ copy_ids: [copy.id] }]);
  });

  test("an AI search says when it fell back, and its titles open", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    libraryPage,
  }) => {
    const title = buildBookTitle();
    const questions: unknown[] = [];
    mockApi.use(
      ...modules({ titles: [title] }),
      bookTitleAskModule(
        {
          interpreted_filters: {
            search: "pride",
            category_id: null,
            language: null,
            available: null,
          },
          results: [title],
          used_fallback: true,
        },
        questions,
      ),
    );
    await libraryPage.goto();

    await page.getByRole("tab", { name: "Ask a question", exact: true }).click();
    await page.getByLabel("What are you looking for?").fill("the one about pride");
    await page.keyboard.press("Enter");

    await expect(page.getByText("AI couldn't read this question")).toBeVisible();
    await expect(page.getByText("Words: pride")).toBeVisible();
    expect(questions).toEqual([{ question: "the one about pride" }]);
    await expect(page).not.toHaveURL(/pride/);
    await libraryPage.button("Pride and Prejudice").click();
    await expect(libraryPage.dialog("Pride and Prejudice")).toBeVisible();
  });

  test("on a phone, an audit is started, scanned, resumed after a reload and closed", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    stockAuditsPage,
  }) => {
    const lost = buildBookCopy({ accession_no: "ACC-000002", barcode: "LIB-2", title: "Emma" });
    const closes: unknown[] = [];
    mockApi.use(
      ...modules({ categories: [buildBookCategory()] }),
      stockAuditsModule({
        campuses: [MAIN_CAMPUS],
        copies: [buildBookCopy({ barcode: "LIB-1" }), lost],
        closes,
      }),
    );
    await page.setViewportSize(PHONE);
    await stockAuditsPage.goto();
    await stockAuditsPage.button("Start audit").click();
    await stockAuditsPage.choose(
      stockAuditsPage.startDialog.getByRole("combobox", { name: "Campus" }),
      "Main Campus",
    );
    await stockAuditsPage.startDialog.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Main Campus, Every category" })).toBeVisible();
    await expect(stockAuditsPage.tab("Missing", 2)).toBeVisible();

    await expect(stockAuditsPage.codeField).toBeFocused();
    await stockAuditsPage.scan("NOPE");
    await expect(page.getByText(UNKNOWN_CODE)).toBeVisible();
    // The refused code is selected, so the next scan replaces it.
    await stockAuditsPage.scan("LIB-1");
    await expect(page.getByText("Recorded", { exact: true })).toBeVisible();
    await expect(stockAuditsPage.missingCopy("ACC-000001")).toHaveCount(0);
    // Until it is dismissed, the refused scan holds the close back.
    await expect(stockAuditsPage.button("Close audit")).toBeDisabled();
    await stockAuditsPage.button("Dismiss NOPE").click();
    await expect(stockAuditsPage.button("Close audit")).toBeEnabled();
    await stockAuditsPage.scan("LIB-1");
    await expect(page.getByText("Already scanned", { exact: true })).toBeVisible();

    await page.reload();
    await expect(stockAuditsPage.tab("Missing", 1)).toBeVisible();
    await expect(stockAuditsPage.codeField).toBeFocused();

    await stockAuditsPage.choose(
      stockAuditsPage.missingCopy("ACC-000002").getByRole("combobox"),
      "Mark lost",
    );
    // The choice gives the focus back, so the next scan goes to the field and not to the select.
    await expect(stockAuditsPage.codeField).toBeFocused();
    await stockAuditsPage.button("Close audit").click();
    await expect(stockAuditsPage.closeConfirm.getByText("1 copy is marked lost")).toBeVisible();
    await stockAuditsPage.closeConfirm
      .getByRole("button", { name: "Close audit", exact: true })
      .click();

    await expect(page.getByText("Marked lost", { exact: true })).toBeVisible();
    await expect(stockAuditsPage.codeField).toHaveCount(0);
    expect(closes).toEqual([{ mark_lost_ids: [lost.id], mark_withdrawn_ids: [] }]);
  });
});

test.describe("library for an accountant", () => {
  test.use({
    authUser: buildUser({
      permissions: ["library.fine-report.view", "library.fine-report.export"],
    }),
  });

  test("shows the overdue report and no other", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    libraryReportsPage,
  }) => {
    mockApi.use(
      overdueReportModule([
        {
          book_issue_id: uuid(),
          book_title: "Emma",
          accession_no: "ACC-000002",
          campus_name: null,
          member_no: "LIB-00007",
          member_name: "Ayesha Khan",
          member_type: "student",
          class_name: "Grade 5",
          issued_on: "2026-11-20",
          due_on: "2026-12-04",
          days_late: 9,
          ageing_bucket: "days_8_30",
          pending_fines: "45.50",
        },
      ]),
    );
    await libraryReportsPage.goto({ path: "/library/reports?kind=circulation" });

    const table = libraryReportsPage.table("Overdue loans");
    await expect(table.getByText("Ayesha Khan")).toBeVisible();
    await expect(table.getByText("45.50")).toBeVisible();
    await expect(libraryReportsPage.tabs).toHaveText(["Overdue loans"]);
    await expect(page.getByRole("button", { name: "Export CSV", exact: true })).toBeVisible();
  });
});

test.describe("a stock audit for a principal", () => {
  test.use({
    authUser: buildUser({
      permissions: [...SCHOOL_ADMIN_PERMISSIONS, "library.stock-audit.view"],
    }),
  });

  test("can be read and not changed", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    stockAuditsPage,
  }) => {
    mockApi.use(
      schoolOrganizationModule({ campuses: [buildCampus(MAIN_CAMPUS)], houses: [] }),
      stockAuditsModule({
        audits: [buildStockAudit()],
        copies: [buildBookCopy()],
      }),
    );
    await stockAuditsPage.goto();
    await expect(page.getByRole("link", { name: "Whole school", exact: true })).toBeVisible();
    await expect(stockAuditsPage.button("Start audit")).toHaveCount(0);

    await page.getByRole("link", { name: "Whole school", exact: true }).click();

    await expect(stockAuditsPage.missingCopy("ACC-000001")).toBeVisible();
    await expect(stockAuditsPage.missingCopy("ACC-000001").getByRole("combobox")).toHaveCount(0);
    await expect(stockAuditsPage.codeField).toHaveCount(0);
    await expect(stockAuditsPage.button("Close audit")).toHaveCount(0);
  });
});
