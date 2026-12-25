import { expect, test } from "@/fixtures";
import { buildUser, SCHOOL_ADMIN_PERMISSIONS } from "@/data/factories";
import {
  buildBookCopy,
  buildLibraryLoan,
  buildLibraryMember,
  buildStaffLibraryFine,
  circulationModule,
  emptyCirculationRequests,
  libraryModule,
  type CirculationOptions,
} from "@/mocks";

/**
 * The lending desk and the fines list against a stubbed API: scanning works from the keyboard
 * alone, and the right requests go out. Whether the API really refuses a suspended member or a
 * self-waiver is its own suite's job (`apps/api/apps/library/`).
 */

const DESK_PERMISSIONS = [
  ...SCHOOL_ADMIN_PERMISSIONS,
  "library.book.view",
  "library.book.issue",
  "library.book.return",
  "library.member.view",
  "library.issue.view",
] as const;

const member = buildLibraryMember();
const emma = buildBookCopy({ title: "Emma", accession_no: "ACC-000001" });
const persuasion = buildBookCopy({ title: "Persuasion", accession_no: "ACC-000002" });
const copies = [emma, persuasion];

const modules = (options: CirculationOptions) => [
  libraryModule({ copies }),
  circulationModule({ members: [member], copies, ...options }),
];

test.describe("lending desk for a librarian", () => {
  test.use({ authUser: buildUser({ permissions: [...DESK_PERMISSIONS] }) });

  test("issues two books to one member by scanning, never touching the mouse", async ({
    mockApi,
    signedIn: _signedIn,
    libraryCirculationPage: desk,
  }) => {
    const received = emptyCirculationRequests();
    mockApi.use(...modules({ received }));
    await desk.goto();
    await expect(desk.memberBox).toBeFocused();

    await desk.scan("MEM-000001");
    await expect(desk.text("Ayesha Khan")).toBeVisible();
    await expect(desk.copyBoxes.first()).toBeFocused();
    await desk.scan("ACC-000001");
    await expect(desk.text(/^Issued ACC-000001/)).toBeVisible();
    await expect(desk.copyBoxes.first()).toBeFocused();
    await expect(desk.copyBoxes.first()).toBeEditable();
    await desk.scan("ACC-000002");
    await expect(desk.text(/^Issued ACC-000002/)).toBeVisible();

    expect(received.issues).toEqual([{ member_id: member.id }, { member_id: member.id }]);

    await desk.button("Next member").click();
    await expect(desk.memberBox).toBeFocused();
  });

  test("keeps the member after a refusal, and the next scan replaces the refused code", async ({
    mockApi,
    signedIn: _signedIn,
    libraryCirculationPage: desk,
  }) => {
    const refusal = "This membership is suspended.";
    mockApi.use(...modules({ issueRefusal: refusal }));
    await desk.goto();
    await expect(desk.memberBox).toBeFocused();
    await desk.scan("MEM-000001");
    await expect(desk.copyBoxes.first()).toBeFocused();

    await desk.scan("ACC-000001");

    await expect(desk.text(refusal)).toBeVisible();
    await expect(desk.text("Ayesha Khan")).toBeVisible();
    await expect(desk.copyBoxes.first()).toBeEditable();
    await desk.scan("ACC-000002");
    await expect(desk.copyBoxes.first()).toHaveValue("ACC-000002");
  });

  test("returns a damaged book on a phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    libraryCirculationPage: desk,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    const received = emptyCirculationRequests();
    mockApi.use(...modules({ loans: [buildLibraryLoan(member, emma)], received }));
    await desk.goto();

    // No member is scanned, so the only copy box is Return's.
    await desk.copyBoxes.fill("ACC-000001");
    await desk.button("Find loan").click();
    await expect(desk.text("Emma")).toBeVisible();
    await desk.button("Return book").click();
    await expect(desk.text("Choose the condition the book came back in.")).toBeVisible();
    expect(received.returns).toEqual([]);

    await desk.radio("Damaged").click();
    await desk.button("Return book").click();

    await expect(desk.text("Returned ACC-000001.")).toBeVisible();
    expect(received.returns).toEqual([{ condition: "damaged" }]);
  });
});

test.describe("library fines for a principal", () => {
  test.use({
    authUser: buildUser({
      permissions: [
        ...SCHOOL_ADMIN_PERMISSIONS,
        "library.book.view",
        "library.fine.view",
        "library.fine.waive",
        "fees.invoice.view",
      ],
    }),
  });

  test("waives one fine, waits on another whose book is out, and follows a posted one to fees", async ({
    mockApi,
    signedIn: _signedIn,
    libraryCirculationPage: desk,
  }) => {
    const returned = buildLibraryLoan(member, emma, { status: "returned" });
    const late = buildLibraryLoan(member, persuasion, { status: "overdue" });
    const other = buildLibraryMember({ member_name: "Bilal Ahmed", member_no: "MEM-000002" });
    const lost = buildLibraryLoan(other, emma, { status: "lost" });
    const received = emptyCirculationRequests();
    mockApi.use(
      ...modules({
        fines: [
          buildStaffLibraryFine(returned),
          buildStaffLibraryFine(late, { fine_type: "overdue", assessed_by_id: null }),
          buildStaffLibraryFine(lost, {
            fine_type: "lost",
            status: "posted",
            posted_fine_id: "fees-fine-1",
          }),
        ],
        received,
      }),
    );
    await desk.goto({ path: "/library/fines" });

    await expect(desk.button("Waive fine for Persuasion, Ayesha Khan")).toBeDisabled();
    await expect(desk.link("View in fees: Bilal Ahmed")).toHaveAttribute(
      "href",
      new RegExp(String(other.student_id)),
    );

    await desk.button("Waive fine for Emma, Ayesha Khan").click();
    const dialog = desk.dialog("Waive the fine for Ayesha Khan");
    await dialog.getByLabel("Reason", { exact: true }).fill("First offence");
    await dialog.getByRole("button", { name: "Waive", exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect(desk.button("Waive fine for Emma, Ayesha Khan")).toHaveCount(0);
    expect(received.waivers).toEqual([{ reason: "First offence" }]);
  });

  test("waives a fine from its row on a phone", async ({
    page,
    mockApi,
    signedIn: _signedIn,
    libraryCirculationPage: desk,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    const returned = buildLibraryLoan(member, emma, {
      status: "returned",
      condition_on_return: "damaged",
    });
    const received = emptyCirculationRequests();
    mockApi.use(...modules({ fines: [buildStaffLibraryFine(returned)], received }));
    await desk.goto({ path: "/library/fines" });

    // The actions are the table's last column, past the screen's edge until scrolled to.
    await desk.button("Waive fine for Emma, Ayesha Khan").click();
    const dialog = desk.dialog("Waive the fine for Ayesha Khan");
    await dialog.getByLabel("Reason", { exact: true }).fill("First offence");
    await dialog.getByRole("button", { name: "Waive", exact: true }).click();

    await expect(dialog).toBeHidden();
    expect(received.waivers).toEqual([{ reason: "First offence" }]);
  });
});
