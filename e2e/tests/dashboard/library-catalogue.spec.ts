// cspell:ignore آنگن خدیجہ مستور
import { expect, test } from "@/fixtures";
import { buildUser, ORG_IDS, SCHOOL_ADMIN_PERMISSIONS, uuid } from "@/data/factories";
import {
  buildBookCategory,
  buildBookCopy,
  buildBookTitle,
  buildCampus,
  buildLibrarySettings,
  emptyLibraryRequests,
  libraryModule,
  schoolOrganizationModule,
  TITLE_HAS_COPIES,
  type LibraryOptions,
} from "@/mocks";

/**
 * The library's catalogue and settings screens against a stubbed API: the right request goes out
 * and the answer reaches the user. Whether the API really refuses a duplicate ISBN or keeps a
 * campus inside the caller's reach is its own suite's job (`apps/api/apps/library/`).
 */

const LIBRARIAN_PERMISSIONS = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "library.book.view",
  "library.book.create",
  "library.book.update",
  "library.book.delete",
  "library.settings.view",
  "library.settings.update",
] as const;

const MAIN_CAMPUS = { id: ORG_IDS.mainCampus, name: "Main Campus" };

const modules = (options: LibraryOptions) => [
  schoolOrganizationModule({ campuses: [buildCampus(MAIN_CAMPUS)], houses: [] }),
  libraryModule({ campuses: [MAIN_CAMPUS], ...options }),
];

test.describe("library catalogue for a librarian", () => {
  test.use({ authUser: buildUser({ permissions: [...LIBRARIAN_PERMISSIONS] }) });

  test("adds a title after fixing a duplicate ISBN, then a copy that shows as available", async ({
    mockApi,
    signedIn: _signedIn,
    libraryPage,
  }) => {
    const fiction = buildBookCategory({ name: "Fiction" });
    const received = emptyLibraryRequests();
    mockApi.use(...modules({ categories: [fiction], titles: [buildBookTitle()], received }));
    await libraryPage.goto();
    await expect(libraryPage.row("Pride and Prejudice", "No copies")).toBeVisible();

    await libraryPage.button("Add title").click();
    const form = libraryPage.dialog("Add title");
    await form.getByLabel("Title", { exact: true }).fill("آنگن");
    await form.getByLabel("Authors", { exact: true }).fill("خدیجہ مستور");
    await form.getByLabel("ISBN", { exact: true }).fill("9780141439518");
    await libraryPage.chooseOption(
      form.getByRole("combobox", { name: "Category", exact: true }),
      "Fiction",
    );
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form.getByText("Another title already has this ISBN.")).toBeVisible();
    await expect(form.getByLabel("Title", { exact: true })).toHaveValue("آنگن");

    await form.getByLabel("ISBN", { exact: true }).fill("");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form).toBeHidden();
    expect(received.titleCreates.at(-1)).toMatchObject({
      title: "آنگن",
      isbn: "",
      subtitle: "",
      publication_year: null,
      book_category_id: fiction.id,
    });

    await libraryPage.button("آنگن").click();
    const sheet = libraryPage.dialog("آنگن");
    await expect(sheet.getByText("No copies to show")).toBeVisible();
    await sheet.getByRole("button", { name: "Add copy", exact: true }).click();
    const copyForm = libraryPage.dialog("Add copy");
    await libraryPage.chooseOption(
      copyForm.getByRole("combobox", { name: "Campus", exact: true }),
      "Main Campus",
    );
    await copyForm.getByRole("button", { name: "Save", exact: true }).click();

    await expect(copyForm).toBeHidden();
    await expect(sheet.getByRole("listitem").filter({ hasText: "Main Campus" })).toBeVisible();
    await expect(sheet.getByText("1 of 1 available")).toBeVisible();
    expect(received.copyCreates).toEqual([
      expect.objectContaining({ campus_id: ORG_IDS.mainCampus, status: "available" }),
    ]);
    expect(received.copyCreates[0]).not.toHaveProperty("accession_no");
  });

  test("search and the open title survive a reload", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    libraryPage,
  }) => {
    const pride = buildBookTitle();
    mockApi.use(
      ...modules({ titles: [pride, buildBookTitle({ title: "Emma", isbn: "9780141439587" })] }),
    );
    await libraryPage.goto();
    await libraryPage.searchBox.fill("pride");
    await expect(libraryPage.row("Emma")).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]search=pride/);
    await libraryPage.button("Pride and Prejudice").click();
    await expect(page).toHaveURL(new RegExp(`[?&]book=${pride.id}`));

    await page.reload();

    await expect(libraryPage.dialog("Pride and Prejudice")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(libraryPage.dialog("Pride and Prejudice")).toBeHidden();
    await expect(libraryPage.searchBox).toHaveValue("pride");
    await expect(libraryPage.row("Emma")).toHaveCount(0);
  });

  test("a title with copies can't be deleted, and the dialog says why", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    libraryPage,
  }) => {
    const title = buildBookTitle();
    mockApi.use(
      ...modules({ titles: [title], copies: [buildBookCopy({ book_title_id: title.id })] }),
    );
    await libraryPage.goto();

    await libraryPage.button("Delete Pride and Prejudice").click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();

    await expect(dialog.getByText(TITLE_HAS_COPIES)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(libraryPage.row("Pride and Prejudice")).toBeVisible();
  });

  test("on a phone, a copy is edited from the title's drawer", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    libraryPage,
  }) => {
    const title = buildBookTitle();
    const received = emptyLibraryRequests();
    mockApi.use(
      ...modules({
        titles: [title],
        copies: [buildBookCopy({ book_title_id: title.id, status: "issued" })],
        received,
      }),
    );
    await page.setViewportSize({ width: 390, height: 800 });
    await libraryPage.goto();

    await libraryPage.button("Pride and Prejudice").click();
    await libraryPage
      .dialog("Pride and Prejudice")
      .getByRole("button", { name: "Edit copy ACC-000001", exact: true })
      .click();
    const form = libraryPage.dialog("Edit copy");
    await expect(form.getByRole("combobox", { name: "Status", exact: true })).toBeDisabled();
    await form.getByLabel("Shelf", { exact: true }).fill("B2");
    await form.getByRole("button", { name: "Save", exact: true }).click();

    await expect(form).toBeHidden();
    await expect(libraryPage.dialog("Pride and Prejudice").getByText("B2")).toBeVisible();
    expect(received.copyUpdates).toHaveLength(1);
    expect(received.copyUpdates[0]).not.toHaveProperty("status");
  });

  test("a fine rate with no fee head warns, and choosing a head clears the warning", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    librarySettingsPage,
  }) => {
    const head = { id: uuid(), code: "LIBFINE", name: "Library fines" };
    const received = emptyLibraryRequests();
    mockApi.use(
      ...modules({ settings: buildLibrarySettings({ fine_fee_head_options: [head] }), received }),
    );
    await librarySettingsPage.goto();
    const warning = page.getByText("until you choose a fee head");

    await librarySettingsPage.field("Fine per day").fill("5.00");
    await expect(warning).toBeVisible();
    await librarySettingsPage.chooseFeeHead("Library fines (LIBFINE)");
    await expect(warning).toHaveCount(0);
    await librarySettingsPage.saveButton.click();

    await expect(librarySettingsPage.saveButton).toBeDisabled();
    expect(received.settingsUpdates).toEqual([
      { overdue_rate_per_day: "5.00", fine_fee_head_id: head.id },
    ]);
  });
});

test.describe("library catalogue for a teacher", () => {
  test.use({
    authUser: buildUser({ permissions: [...SCHOOL_ADMIN_PERMISSIONS, "library.book.view"] }),
  });

  test("shows the titles and copies with nothing to change, and no Settings tab", async ({
    mockApi,
    signedIn: _signedIn,
    libraryPage,
  }) => {
    const title = buildBookTitle();
    mockApi.use(
      ...modules({ titles: [title], copies: [buildBookCopy({ book_title_id: title.id })] }),
    );
    await libraryPage.goto();

    await expect(libraryPage.row("Pride and Prejudice", "1 of 1 available")).toBeVisible();
    await expect(libraryPage.tab("Categories")).toBeVisible();
    await expect(libraryPage.tab("Settings")).toHaveCount(0);
    await expect(libraryPage.button("Add title")).toHaveCount(0);
    await expect(libraryPage.button("Edit Pride and Prejudice")).toHaveCount(0);
    await expect(libraryPage.button("Delete Pride and Prejudice")).toHaveCount(0);

    await libraryPage.button("Pride and Prejudice").click();
    const sheet = libraryPage.dialog("Pride and Prejudice");
    await expect(sheet.getByText("ACC-000001")).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Add copy" })).toHaveCount(0);
    await expect(sheet.getByRole("button", { name: /^Edit copy/ })).toHaveCount(0);
  });
});
