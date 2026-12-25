// cspell:ignore لائبریری مقررہ تاریخ
import { LOCALE_COOKIE_NAME } from "@/constants";
import { buildGuardianUser, buildRole } from "@/data/factories";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import {
  ALL_PORTAL_MODULES_ON,
  AYESHA,
  PORTAL_IDS,
  PortalStore,
  buildPortalCatalogueTitle,
  buildPortalLibraryFine,
  buildPortalLoan,
  portalLibraryModule,
  portalModule,
  type MockApi,
} from "@/mocks";

/**
 * A child's library page against a stubbed API, reached through the portal's Library tab: books on
 * loan with a late one marked, fines with a way to the fees for a posted one, past loans, and the
 * catalogue search with its term in the address. The stub narrows by the child the page asks for,
 * so a sibling's row showing up would mean the page asked for the wrong child. Which rows a
 * guardian may see is the Django suite's job, and the live lane's (`library-journey.spec.ts`).
 */

const PHONE = { width: 390, height: 844 };
const LONG_TITLE = "Encyclopedia".repeat(12);

function stubFamily(
  mockApi: MockApi,
  { currentTitle = "The Secret Garden", store = new PortalStore() } = {},
): void {
  mockApi.use(portalModule(store));
  mockApi.use(
    portalLibraryModule({
      loans: [
        buildPortalLoan({ book_title: currentTitle }),
        buildPortalLoan({
          id: "00000000-0000-4000-b000-000000000092",
          book_title: "Kim",
          issued_on: "2026-10-20",
          due_on: "2026-11-03",
          status: "overdue",
        }),
        buildPortalLoan({
          id: "00000000-0000-4000-b000-000000000093",
          book_title: "Oliver Twist",
          issued_on: "2026-09-01",
          due_on: "2026-09-15",
          returned_on: "2026-09-14",
          status: "returned",
        }),
        buildPortalLoan({
          id: "00000000-0000-4000-b000-000000000094",
          book_title: "Bilal's Atlas",
          student_id: PORTAL_IDS.bilal,
        }),
      ],
      fines: [buildPortalLibraryFine({ book_title: "Oliver Twist" })],
      titles: [
        buildPortalCatalogueTitle(),
        buildPortalCatalogueTitle({
          id: "00000000-0000-4000-b000-000000000095",
          title: "Star Atlas",
          available_copies: 0,
        }),
      ],
    }),
  );
}

test.describe("a child's library", () => {
  test.use({ authUser: buildGuardianUser() });

  test("shows the loans and fines of the selected child, and the other child's after a switch", async ({
    page,
    mockApi,
    portalPage,
    portalLibraryPage,
    signedIn: _signedIn,
  }) => {
    stubFamily(mockApi);
    await portalPage.goto();
    await portalPage.tab("Library").click();

    await expect(portalLibraryPage.heading).toHaveText("Library");
    await expect(portalLibraryPage.rows("Books on loan", "Kim")).toContainText("Overdue");
    await expect(portalLibraryPage.rows("Books on loan", "The Secret Garden")).toContainText(
      "due November 24th, 2026",
    );
    await expect(portalLibraryPage.rows("Past loans", "Oliver Twist")).toContainText("Returned");
    const fine = portalLibraryPage.rows("Library fines", "Oliver Twist");
    await expect(fine).toContainText("60.00");
    await expect(fine).toContainText("Added to fees");
    await expect(portalLibraryPage.feesLink(fine)).toHaveAttribute(
      "href",
      `/portal/${PORTAL_IDS.ayesha}/fees`,
    );
    await expect(page.getByText("Bilal's Atlas")).toHaveCount(0);

    await portalPage.chooseChild("Bilal Khan");

    await expect(page).toHaveURL(new RegExp(`/portal/${PORTAL_IDS.bilal}/library$`));
    await expect(portalLibraryPage.rows("Books on loan", "Bilal's Atlas")).toBeVisible();
    await expect(portalLibraryPage.section("Library fines")).toContainText("No library fines");
    await expect(page.getByText("The Secret Garden")).toHaveCount(0);
  });

  test("the search starts empty, and a reload keeps its term and results", async ({
    page,
    mockApi,
    portalPage,
    portalLibraryPage,
    signedIn: _signedIn,
  }) => {
    stubFamily(mockApi);
    await portalPage.goto();
    await portalPage.tab("Library").click();
    await expect(portalLibraryPage.section("Search the library")).toContainText("Look for a book");

    await portalLibraryPage.searchBox.fill("atlas");

    const available = portalLibraryPage.rows("Search the library", "Atlas of the World");
    await expect(available).toContainText("2 copies available");
    await expect(portalLibraryPage.rows("Search the library", "Star Atlas")).toContainText(
      "Not available now",
    );
    await expect(page).toHaveURL(/\?search=atlas$/);

    await page.reload();

    await expect(portalLibraryPage.searchBox).toHaveValue("atlas");
    await expect(available).toBeVisible();
  });

  test("has no Library tab when the school has the library off", async ({
    mockApi,
    portalPage,
    signedIn: _signedIn,
  }) => {
    mockApi.use(
      portalModule(new PortalStore({ modules: { ...ALL_PORTAL_MODULES_ON, library: false } })),
    );
    await portalPage.goto();

    await expect(portalPage.tab("Fees")).toBeVisible();
    await expect(portalPage.tab("Library")).toHaveCount(0);
  });
});

test.describe("a student's own library", () => {
  test.use({
    authUser: buildGuardianUser({
      email: "student@cityschool.test",
      full_name: "Ayesha Khan",
      roles: [buildRole({ slug: "student", name: "Student", scope: "own" })],
    }),
  });

  test("shows a student their own loans and fines, with no child to choose", async ({
    page,
    mockApi,
    portalPage,
    portalLibraryPage,
    signedIn: _signedIn,
  }) => {
    stubFamily(mockApi, { store: new PortalStore({ children: [AYESHA] }) });
    await portalPage.goto();
    await portalPage.tab("Library").click();

    await expect(page).toHaveURL(new RegExp(`/portal/${PORTAL_IDS.ayesha}/library$`));
    await expect(portalLibraryPage.rows("Books on loan", "Kim")).toContainText("Overdue");
    await expect(portalLibraryPage.rows("Library fines", "Oliver Twist")).toContainText("60.00");
    await expect(page.getByText("Bilal's Atlas")).toHaveCount(0);
    await expect(portalPage.switcher).toHaveCount(0);
  });
});

test.describe("in Urdu", () => {
  test.use({ authUser: buildGuardianUser() });

  test("reads right to left, with a loan's state on the left of its title", async ({
    page,
    mockApi,
    signedIn: _signedIn,
  }) => {
    stubFamily(mockApi);
    await page
      .context()
      .addCookies([{ name: LOCALE_COOKIE_NAME, value: "ur", url: env.DASHBOARD_URL }]);

    // The page object's names are the English ones, so this reaches the page by its address.
    await page.goto(`/portal/${PORTAL_IDS.ayesha}/library`);

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("لائبریری");
    const row = page.getByRole("listitem").filter({ hasText: "Kim" });
    const title = await row.getByText("Kim", { exact: true }).boundingBox();
    const state = await row.getByText("مقررہ تاریخ گزر چکی", { exact: true }).boundingBox();
    expect(state?.x ?? Number.POSITIVE_INFINITY).toBeLessThan(title?.x ?? 0);
  });
});

test.describe("phone-width layout", () => {
  test.use({ authUser: buildGuardianUser(), viewport: PHONE });

  test("fits a 390px screen, even with one long word for a title", async ({
    page,
    mockApi,
    portalPage,
    portalLibraryPage,
    signedIn: _signedIn,
  }) => {
    stubFamily(mockApi, { currentTitle: LONG_TITLE });
    await portalPage.goto();
    await portalPage.tab("Library").click();

    const row = portalLibraryPage.rows("Books on loan", LONG_TITLE);
    await expect(row).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    // Clipped text would not widen the page, so the state's own place is checked too.
    const state = await row.getByText("On loan", { exact: true }).boundingBox();
    expect((state?.x ?? Number.POSITIVE_INFINITY) + (state?.width ?? 0)).toBeLessThanOrEqual(
      PHONE.width,
    );
  });
});
