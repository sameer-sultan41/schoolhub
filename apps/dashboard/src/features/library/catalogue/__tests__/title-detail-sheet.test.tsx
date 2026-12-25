import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderSection } from "@/features/library/__tests__/library-section-render";
import {
  asUser,
  fill,
  LIBRARIAN_KEYS,
  save,
  stubLibraryReads,
} from "@/features/library/__tests__/library-test-support";
import { ApiError, Services } from "@/services";
import {
  categoryRecord,
  COPY_ID,
  copyRecord,
  fieldError,
  MAIN_CAMPUS_ID,
  OLD_CAMPUS_ID,
  serverError,
  TITLE_ID,
  titleRecord,
} from "@/services/modules/library/__tests__/library-fixtures";
import { lastArg, mocked, numberedPage, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { CatalogueSection } from "../catalogue-section";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => {
  const mocks = jest.requireActual<{ libraryServicesMock: () => unknown }>(
    "@/features/library/__tests__/library-services-mock",
  );
  return mocks.libraryServicesMock();
});

const copies = Services.bookCopies;
const PRIDE = "Pride and Prejudice";
const ACCESSION = "ACC-000001";

/** Opens the title's sheet straight from its link. */
async function renderSheet(query = "") {
  setUrl(`/library/catalogue?book=${TITLE_ID}${query}`);
  const user = renderSection(<CatalogueSection />);
  return { user, sheet: await screen.findByRole("dialog", { name: PRIDE }) };
}

async function openCopyForm(button: string, name: string) {
  const { user, sheet } = await renderSheet();
  await user.click(await within(sheet).findByRole("button", { name: button }));
  return { user, dialog: await screen.findByRole("dialog", { name }) };
}

const openEditCopy = () => openCopyForm(`Edit copy ${ACCESSION}`, "Edit copy");
const openAddCopy = () => openCopyForm("Add copy", "Add copy");

describe("title detail sheet", () => {
  beforeEach(() => {
    asUser(...LIBRARIAN_KEYS);
    stubLibraryReads();
  });

  it("opens from the title and puts it in the URL, then closes and clears it", async () => {
    setUrl("/library/catalogue");
    renderWithProviders(<CatalogueSection />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: PRIDE }));
    const sheet = await screen.findByRole("dialog", { name: PRIDE });
    expect(urlParam("book")).toBe(TITLE_ID);
    expect(await within(sheet).findByText("A comedy of manners.")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(urlParam("book")).toBeNull();
  });

  it("says when the title no longer exists", async () => {
    mocked(Services.bookTitles.fetchTitle).mockRejectedValue(
      new ApiError({ code: "not_found", message: "Not found.", status: 404, url: "/book-titles" }),
    );
    setUrl(`/library/catalogue?book=${TITLE_ID}`);
    renderWithProviders(<CatalogueSection />);

    expect(await screen.findByText("This title no longer exists.")).toBeInTheDocument();
  });

  it("offers a retry when the title fails to load", async () => {
    mocked(Services.bookTitles.fetchTitle).mockRejectedValueOnce(serverError());
    setUrl(`/library/catalogue?book=${TITLE_ID}`);
    renderWithProviders(<CatalogueSection />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("A comedy of manners.")).toBeInTheDocument();
  });

  it("never shows an unread category as no category, and names it after Try again", async () => {
    const fetchAll = mocked(Services.bookCategories.fetchAllCategories);
    fetchAll.mockRejectedValue(serverError());
    const { user, sheet } = await renderSheet();

    expect(await within(sheet).findByText("Name unavailable")).toBeInTheDocument();
    expect(within(sheet).getByText("The categories couldn't be loaded.")).toBeInTheDocument();

    fetchAll.mockResolvedValue([categoryRecord()]);
    await user.click(within(sheet).getByRole("button", { name: "Try again" }));

    expect(await within(sheet).findByText("Fiction")).toBeInTheDocument();
  });

  it("shows the placeholder when the cover image fails to load", async () => {
    mocked(Services.bookTitles.fetchTitle).mockResolvedValue(
      titleRecord({ cover_url: "https://files.test/cover.png" }),
    );
    const { sheet } = await renderSheet();
    const image = await waitFor(() => {
      const found = sheet.querySelector("img");
      if (!found) throw new Error("no cover yet");
      return found;
    });

    fireEvent.error(image);

    expect(sheet.querySelector("img")).toBeNull();
  });
});

describe("copies", () => {
  beforeEach(() => {
    asUser(...LIBRARIAN_KEYS);
    stubLibraryReads();
  });

  it("lists each copy with its campus, or as shared by all campuses", async () => {
    mocked(copies.fetchCopyPage).mockResolvedValue(
      numberedPage([
        copyRecord(),
        copyRecord({ id: "k2", accession_no: "ACC-2", campus_id: null, campus_name: null }),
      ]),
    );
    const { sheet } = await renderSheet();

    const [first, second] = await within(sheet).findAllByRole("listitem");
    if (!first || !second) throw new Error("expected two copies");
    expect(within(first).getByText("Main Campus")).toBeInTheDocument();
    expect(within(first).getByText("Available")).toBeInTheDocument();
    expect(within(second).getByText("Shared by all campuses")).toBeInTheDocument();
  });

  it("keeps the status filter and page in the URL, apart from the directory's", async () => {
    mocked(copies.fetchCopyPage).mockResolvedValue(
      numberedPage([copyRecord()], { page: 2, totalPages: 3 }),
    );
    const { user, sheet } = await renderSheet("&copies_page=2");
    await within(sheet).findByText(ACCESSION);
    expect(lastArg(mocked(copies.fetchCopyPage))).toMatchObject({
      bookTitleId: TITLE_ID,
      page: 2,
    });

    await user.click(within(sheet).getByRole("button", { name: "Next page" }));
    expect(urlParam("copies_page")).toBe("3");
    expect(urlParam("page")).toBeNull();

    await pick(user, "Copy status", "Lost");
    expect(urlParam("copy_status")).toBe("lost");
    expect(urlParam("copies_page")).toBeNull();
    await waitFor(() => {
      expect(lastArg(mocked(copies.fetchCopyPage))).toMatchObject({ status: "lost", page: 1 });
    });
  });

  it("tells no copies from a filter with no match, and a failed read from both", async () => {
    mocked(copies.fetchCopyPage).mockResolvedValue(numberedPage([]));
    const { user } = await renderSheet();
    expect(await screen.findByText("No copies to show")).toBeInTheDocument();

    await pick(user, "Copy status", "Lost");
    expect(await screen.findByText("No copies with this status")).toBeInTheDocument();

    mocked(copies.fetchCopyPage).mockRejectedValue(serverError());
    await pick(user, "Copy status", "Damaged");
    expect(await screen.findByText(/Something went wrong on our side/)).toBeInTheDocument();
  });

  it("shows a role that only reads books the copies, with no add or edit", async () => {
    asUser("library.book.view");
    const { sheet } = await renderSheet();

    await within(sheet).findByText(ACCESSION);
    await screen.findByText(USER_LOADED);
    expect(within(sheet).queryByRole("button", { name: "Add copy" })).not.toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: /^Edit copy/ })).not.toBeInTheDocument();
  });

  it("adds a copy shared by all campuses, with the number left to the server", async () => {
    mocked(copies.createCopy).mockResolvedValue(copyRecord());
    const { user, dialog } = await openAddCopy();

    await fill(user, dialog, "Purchase price", "1250.50");
    await save(user, dialog);

    await waitFor(() => {
      expect(copies.createCopy).toHaveBeenCalledWith({
        book_title_id: TITLE_ID,
        barcode: "",
        shelf_location: "",
        purchase_date: null,
        purchase_price: "1250.50",
        condition: "good",
        campus_id: null,
        status: "available",
      });
    });
  });

  it("offers every status but issued", async () => {
    const { user, dialog } = await openEditCopy();

    await user.click(within(dialog).getByRole("combobox", { name: "Status" }));

    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "Available",
      "Reserved",
      "Lost",
      "Damaged",
      "Withdrawn",
    ]);
  });

  it("locks an issued copy's status, and sends only the field that changed", async () => {
    mocked(copies.fetchCopyPage).mockResolvedValue(
      numberedPage([copyRecord({ status: "issued" })]),
    );
    mocked(copies.updateCopy).mockResolvedValue(copyRecord({ status: "issued" }));
    const { user, dialog } = await openEditCopy();

    const status = within(dialog).getByRole("combobox", { name: "Status" });
    expect(status).toBeDisabled();
    expect(status).toHaveTextContent("Issued");
    await fill(user, dialog, "Shelf", "");
    await save(user, dialog);

    await waitFor(() => {
      expect(copies.updateCopy).toHaveBeenCalledTimes(1);
    });
    expect(copies.updateCopy).toHaveBeenCalledWith(COPY_ID, { shelf_location: "" });
  });

  it("Save waits for a change to the copy", async () => {
    const { user, dialog } = await openEditCopy();
    const saveButton = within(dialog).getByRole("button", { name: "Save" });
    expect(saveButton).toBeDisabled();

    await fill(user, dialog, "Shelf", "B2");

    expect(saveButton).toBeEnabled();
  });

  it("shows the server's campus refusal on the campus and keeps the choice", async () => {
    const issue = "You cannot put a copy in this campus.";
    mocked(copies.updateCopy).mockRejectedValue(fieldError("campus_id", issue));
    const { user, dialog } = await openEditCopy();

    await pick(user, "Campus", "Shared by all campuses");
    await save(user, dialog);

    const campus = within(dialog).getByRole("combobox", { name: "Campus" });
    await waitFor(() => {
      expect(campus).toHaveAccessibleDescription(issue);
    });
    expect(campus).toHaveTextContent("Shared by all campuses");
    expect(copies.updateCopy).toHaveBeenCalledWith(COPY_ID, { campus_id: null });
  });

  it("keeps showing the campus of a copy whose campus was deactivated", async () => {
    mocked(copies.fetchCopyPage).mockResolvedValue(
      numberedPage([copyRecord({ campus_id: OLD_CAMPUS_ID, campus_name: "Old Campus" })]),
    );
    const { user, dialog } = await openEditCopy();

    const campus = within(dialog).getByRole("combobox", { name: "Campus" });
    await waitFor(() => {
      expect(campus).toHaveTextContent("Old Campus");
    });
    await pick(user, "Campus", "Main Campus");
    mocked(copies.updateCopy).mockResolvedValue(copyRecord());
    await save(user, dialog);
    await waitFor(() => {
      expect(copies.updateCopy).toHaveBeenCalledWith(COPY_ID, { campus_id: MAIN_CAMPUS_ID });
    });
  });

  it("needs an accession number on an edit", async () => {
    const { user, dialog } = await openEditCopy();

    await fill(user, dialog, "Accession number", "");
    await save(user, dialog);

    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(copies.updateCopy).not.toHaveBeenCalled();
  });
});
