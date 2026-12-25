// cspell:ignore آنگن خدیجہ مستور
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  asUser,
  fill,
  LIBRARIAN_KEYS,
  save,
  stubLibraryReads,
} from "@/features/library/__tests__/library-test-support";
import { EMPTY_VALUE } from "@/lib/constants";
import { Services } from "@/services";
import {
  categoryRecord,
  conflictError,
  fieldError,
  FICTION_ID,
  serverError,
  TITLE_HAS_COPIES,
  TITLE_ID,
  titleRecord,
} from "@/services/modules/library/__tests__/library-fixtures";
import { lastArg, mocked, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl, stubObjectUrls } from "@/test-utils";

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

const titles = Services.bookTitles;
const PRIDE = "Pride and Prejudice";

function renderSection() {
  renderWithProviders(
    <>
      <UserLoaded />
      <CatalogueSection />
    </>,
  );
  return userEvent.setup();
}

async function openEdit() {
  const user = renderSection();
  await user.click(await screen.findByRole("button", { name: `Edit ${PRIDE}` }));
  return { user, dialog: await screen.findByRole("dialog", { name: "Edit title" }) };
}

describe("catalogue", () => {
  beforeEach(() => {
    setUrl("/library/catalogue");
    asUser(...LIBRARIAN_KEYS);
    stubLibraryReads();
  });

  describe("list", () => {
    it("shows each title with its category path and how many copies are available", async () => {
      renderSection();

      await screen.findByText(PRIDE);
      const row = rowOf(PRIDE);
      expect(row.getByText("Jane Austen")).toBeInTheDocument();
      expect(await row.findByText("Fiction")).toBeInTheDocument();
      expect(row.getByText("2 of 3 available")).toBeInTheDocument();
    });

    it("shows no dash for a title whose category is still loading", async () => {
      mocked(Services.bookCategories.fetchAllCategories).mockReturnValue(
        new Promise(() => undefined),
      );
      renderSection();

      await screen.findByText(PRIDE);
      expect(rowOf(PRIDE).queryByText(EMPTY_VALUE)).not.toBeInTheDocument();
      expect(rowOf(PRIDE).queryByText("Name unavailable")).not.toBeInTheDocument();
    });

    it("keeps the dash for no category when the categories fail, and loads them again", async () => {
      const fetchAll = mocked(Services.bookCategories.fetchAllCategories);
      fetchAll.mockRejectedValue(serverError());
      mocked(titles.fetchTitlePage).mockResolvedValue(
        numberedPage([
          titleRecord(),
          titleRecord({ id: "b", title: "Emma", book_category_id: null }),
        ]),
      );
      const user = renderSection();

      expect(await screen.findByText("The categories couldn't be loaded.")).toBeInTheDocument();
      expect(await screen.findByText("Name unavailable")).toBeInTheDocument();
      expect(rowOf(PRIDE).queryByText(EMPTY_VALUE)).not.toBeInTheDocument();
      expect(rowOf("Emma").getByText(EMPTY_VALUE)).toBeInTheDocument();

      fetchAll.mockResolvedValue([categoryRecord()]);
      await user.click(screen.getByRole("button", { name: "Try again" }));

      expect(await rowOf(PRIDE).findByText("Fiction")).toBeInTheDocument();
      expect(screen.queryByText("The categories couldn't be loaded.")).not.toBeInTheDocument();
    });

    it("isolates an Urdu title's direction from the row around it", async () => {
      mocked(titles.fetchTitlePage).mockResolvedValue(
        numberedPage([titleRecord({ title: "آنگن", subtitle: "", authors: "خدیجہ مستور" })]),
      );
      renderSection();

      expect((await screen.findByText("آنگن")).tagName).toBe("BDI");
      expect(screen.getByText("خدیجہ مستور").tagName).toBe("BDI");
    });

    it("tells a title with no copies from one with none available", async () => {
      mocked(titles.fetchTitlePage).mockResolvedValue(
        numberedPage([
          titleRecord({ id: "a", title: "Empty", total_copies: 0, available_copies: 0 }),
          titleRecord({ id: "b", title: "Lent", total_copies: 2, available_copies: 0 }),
        ]),
      );
      renderSection();

      await screen.findByText("Empty");
      expect(rowOf("Empty").getByText("No copies")).toBeInTheDocument();
      expect(rowOf("Lent").getByText("0 of 2 available")).toBeInTheDocument();
    });

    it("reads the search, filters and page from the URL", async () => {
      mocked(titles.fetchTitlePage).mockResolvedValue(
        numberedPage([titleRecord()], { page: 2, totalPages: 3 }),
      );
      setUrl(`/library/catalogue?search=pride&category=${FICTION_ID}&availability=none&page=2`);
      renderSection();

      await waitFor(() => {
        expect(lastArg(mocked(titles.fetchTitlePage))).toMatchObject({
          search: "pride",
          categoryId: FICTION_ID,
          available: false,
          page: 2,
        });
      });
    });

    it("writes a filter to the URL and returns to page 1", async () => {
      mocked(titles.fetchTitlePage).mockResolvedValue(
        numberedPage([titleRecord()], { page: 2, totalPages: 3 }),
      );
      setUrl("/library/catalogue?page=2");
      const user = renderSection();
      await screen.findByText(PRIDE);

      await pick(user, "Availability", "Has an available copy");

      expect(urlParam("availability")).toBe("available");
      expect(urlParam("page")).toBeNull();
      await waitFor(() => {
        expect(lastArg(mocked(titles.fetchTitlePage))).toMatchObject({ available: true, page: 1 });
      });
    });

    it("tells an empty catalogue from one the filters emptied", async () => {
      mocked(titles.fetchTitlePage).mockResolvedValue(numberedPage([]));
      const user = renderSection();

      expect(await screen.findByText("No titles yet")).toBeInTheDocument();
      await pick(user, "Availability", "No available copy");
      expect(await screen.findByText("Nothing matches these filters")).toBeInTheDocument();
    });

    it("marks the table busy while it loads", () => {
      mocked(titles.fetchTitlePage).mockReturnValue(new Promise(() => undefined));
      renderSection();

      expect(screen.getByRole("table", { name: "Library titles" })).toHaveAttribute(
        "aria-busy",
        "true",
      );
      expect(screen.queryByText("No titles yet")).not.toBeInTheDocument();
    });

    it("says why the list failed, and loads it on Try again", async () => {
      mocked(titles.fetchTitlePage).mockRejectedValueOnce(serverError());
      const user = renderSection();

      expect(await screen.findByText(/Something went wrong on our side/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByText(PRIDE)).toBeInTheDocument();
    });
  });

  describe("permissions", () => {
    it("gives a role that only reads books no add, edit or delete", async () => {
      asUser("library.book.view");
      renderSection();

      await screen.findByText(USER_LOADED);
      await screen.findByText(PRIDE);
      expect(screen.queryByRole("button", { name: "Add title" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: `Edit ${PRIDE}` })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: `Delete ${PRIDE}` })).not.toBeInTheDocument();
    });

    it("shows only the action the role's own key allows", async () => {
      asUser("library.book.view", "library.book.update");
      renderSection();

      expect(await screen.findByRole("button", { name: `Edit ${PRIDE}` })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add title" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: `Delete ${PRIDE}` })).not.toBeInTheDocument();
    });

    it("offers no action to a role that holds the write keys without the read key", async () => {
      asUser("library.book.create", "library.book.update", "library.book.delete");
      renderSection();

      await screen.findByText(USER_LOADED);
      await screen.findByText(PRIDE);
      expect(screen.queryByRole("button", { name: `Edit ${PRIDE}` })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: `Delete ${PRIDE}` })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add title" })).not.toBeInTheDocument();
    });
  });

  describe("form", () => {
    it("adds a title, sending blanks as empty text and nulls", async () => {
      mocked(titles.createTitle).mockResolvedValue(titleRecord());
      const user = renderSection();

      await user.click(await screen.findByRole("button", { name: "Add title" }));
      const dialog = await screen.findByRole("dialog", { name: "Add title" });
      await fill(user, dialog, "Title", "Aangan");
      await fill(user, dialog, "Authors", "Khadija Mastoor");
      await fill(user, dialog, "Publication year", "1962");
      await save(user, dialog);

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(titles.createTitle).toHaveBeenCalledWith({
        title: "Aangan",
        subtitle: "",
        authors: "Khadija Mastoor",
        isbn: "",
        publisher: "",
        edition: "",
        publication_year: 1962,
        language: "",
        book_category_id: null,
        cover_file_id: null,
        description: "",
      });
    });

    it("refuses a form with no title or author before sending", async () => {
      const user = renderSection();

      await user.click(await screen.findByRole("button", { name: "Add title" }));
      const dialog = await screen.findByRole("dialog", { name: "Add title" });
      await save(user, dialog);

      expect(await within(dialog).findAllByText("This field is required.")).toHaveLength(2);
      expect(titles.createTitle).not.toHaveBeenCalled();
    });

    it("test server ISBN error shows on the field", async () => {
      const issue = "Enter a valid ISBN-10 or ISBN-13; the check digit must match.";
      mocked(titles.updateTitle).mockRejectedValue(fieldError("isbn", issue));
      const { user, dialog } = await openEdit();

      await fill(user, dialog, "ISBN", "9780141439519");
      await save(user, dialog);

      await waitFor(() => {
        expect(within(dialog).getByLabelText("ISBN")).toHaveAccessibleDescription(issue);
      });
      expect(within(dialog).getByLabelText("ISBN")).toBeInvalid();
      expect(within(dialog).getByLabelText("ISBN")).toHaveValue("9780141439519");
    });

    it("test clearing an optional text field sends an empty string", async () => {
      mocked(titles.updateTitle).mockResolvedValue(titleRecord({ subtitle: "" }));
      const { user, dialog } = await openEdit();

      await fill(user, dialog, "Subtitle", "");
      await fill(user, dialog, "Description", "");
      await save(user, dialog);

      await waitFor(() => {
        expect(titles.updateTitle).toHaveBeenCalledWith(TITLE_ID, {
          subtitle: "",
          description: "",
        });
      });
    });

    it("an unrelated edit sends only the edited field, and Save waits for a change", async () => {
      mocked(titles.updateTitle).mockResolvedValue(titleRecord({ edition: "3rd" }));
      const { user, dialog } = await openEdit();
      expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();

      await fill(user, dialog, "Edition", "3rd");
      await save(user, dialog);

      await waitFor(() => {
        expect(titles.updateTitle).toHaveBeenCalledWith(TITLE_ID, { edition: "3rd" });
      });
    });

    it("keeps what was typed when a save fails, and saves on the next try", async () => {
      mocked(titles.updateTitle).mockRejectedValueOnce(new Error("offline"));
      mocked(titles.updateTitle).mockResolvedValue(titleRecord());
      const { user, dialog } = await openEdit();

      await fill(user, dialog, "Edition", "3rd");
      await save(user, dialog);

      expect(
        await within(dialog).findByText("Something went wrong. Please try again."),
      ).toBeInTheDocument();
      expect(within(dialog).getByLabelText("Edition")).toHaveValue("3rd");
      await save(user, dialog);
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
    });

    it("sends one request for a double click, and disables Save while it runs", async () => {
      mocked(titles.updateTitle).mockReturnValue(new Promise(() => undefined));
      const { user, dialog } = await openEdit();

      await fill(user, dialog, "Edition", "3rd");
      await user.dblClick(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(within(dialog).getByText("Saving").closest("button")).toBeDisabled();
      });
      expect(titles.updateTitle).toHaveBeenCalledTimes(1);
    });

    it("uploads a cover under the library's purpose and saves its file id", async () => {
      const restore = stubObjectUrls("blob:cover");
      try {
        mocked(Services.files.uploadFile).mockResolvedValue("file-9");
        mocked(titles.updateTitle).mockResolvedValue(titleRecord({ cover_file_id: "file-9" }));
        const { user, dialog } = await openEdit();

        await user.upload(
          within(dialog).getByLabelText("Cover"),
          new File(["x"], "cover.webp", { type: "image/webp" }),
        );
        await within(dialog).findByRole("button", { name: "Remove cover" });
        await save(user, dialog);

        await waitFor(() => {
          expect(titles.updateTitle).toHaveBeenCalledWith(TITLE_ID, { cover_file_id: "file-9" });
        });
        expect(mocked(Services.files.uploadFile).mock.calls[0]).toContain("library.book-cover");
      } finally {
        restore();
      }
    });

    it("removes a saved cover", async () => {
      mocked(titles.fetchTitlePage).mockResolvedValue(
        numberedPage([titleRecord({ cover_file_id: "file-1", cover_url: "https://x.test/1.png" })]),
      );
      mocked(titles.updateTitle).mockResolvedValue(titleRecord());
      const { user, dialog } = await openEdit();

      await user.click(within(dialog).getByRole("button", { name: "Remove cover" }));
      await save(user, dialog);

      await waitFor(() => {
        expect(titles.updateTitle).toHaveBeenCalledWith(TITLE_ID, { cover_file_id: null });
      });
    });
  });

  it("test delete conflict shows the server reason", async () => {
    mocked(titles.deleteTitle).mockRejectedValue(conflictError(TITLE_HAS_COPIES));
    const user = renderSection();

    await user.click(await screen.findByRole("button", { name: `Delete ${PRIDE}` }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByText(TITLE_HAS_COPIES)).toBeInTheDocument();
    expect(titles.deleteTitle).toHaveBeenCalledWith(TITLE_ID);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });
});
