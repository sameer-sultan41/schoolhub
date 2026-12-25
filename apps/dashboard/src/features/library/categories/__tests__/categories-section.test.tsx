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
  CATEGORY_HAS_TITLES,
  categoryRecord,
  conflictError,
  FICTION_ID,
  fieldError,
  serverError,
  URDU_ID,
  urduCategory,
} from "@/services/modules/library/__tests__/library-fixtures";
import { lastArg, mocked, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { CategoriesSection } from "../categories-section";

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

const categories = Services.bookCategories;

function renderSection() {
  renderWithProviders(
    <>
      <UserLoaded />
      <CategoriesSection />
    </>,
  );
  return userEvent.setup();
}

async function openEdit(name: string) {
  const user = renderSection();
  await user.click(await screen.findByRole("button", { name: `Edit ${name}` }));
  return { user, dialog: await screen.findByRole("dialog", { name: "Edit category" }) };
}

describe("book categories", () => {
  beforeEach(() => {
    setUrl("/library/categories");
    asUser(...LIBRARIAN_KEYS);
    stubLibraryReads();
  });

  it("lists each category with its parent", async () => {
    renderSection();

    const row = (await screen.findByText("Urdu novels")).closest("tr");
    if (!row) throw new Error("no row");
    expect(await within(row).findByText("Fiction")).toBeInTheDocument();
  });

  it("never shows an unread parent as no parent, and names it after Try again", async () => {
    mocked(categories.fetchAllCategories).mockRejectedValue(serverError());
    const user = renderSection();

    expect(
      await screen.findByText("The parent category names couldn't be loaded."),
    ).toBeInTheDocument();
    expect(await screen.findByText("Name unavailable")).toBeInTheDocument();
    expect(rowOf("Fiction").getByText(EMPTY_VALUE)).toBeInTheDocument();

    mocked(categories.fetchAllCategories).mockResolvedValue([categoryRecord(), urduCategory()]);
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await rowOf("Urdu novels").findByText("Fiction")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("keeps the parent filter in the URL and asks for its subcategories", async () => {
    const user = renderSection();
    await screen.findByText("Urdu novels");

    await pick(user, "Parent category", "Fiction");

    expect(urlParam("parent")).toBe(FICTION_ID);
    await waitFor(() => {
      expect(lastArg(mocked(categories.fetchCategoryPage))).toMatchObject({ parentId: FICTION_ID });
    });
  });

  it("adds a subcategory", async () => {
    mocked(categories.createCategory).mockResolvedValue(categoryRecord());
    const user = renderSection();

    await user.click(await screen.findByRole("button", { name: "Add category" }));
    const dialog = await screen.findByRole("dialog", { name: "Add category" });
    await fill(user, dialog, "Name", "Poetry");
    await user.click(within(dialog).getByRole("combobox", { name: "Parent category" }));
    await user.click(await screen.findByRole("option", { name: "Fiction › Urdu novels" }));
    await save(user, dialog);

    await waitFor(() => {
      expect(categories.createCategory).toHaveBeenCalledWith({
        name: "Poetry",
        parent_id: URDU_ID,
        description: "",
      });
    });
  });

  it("never offers a category or its subcategories as its own parent", async () => {
    mocked(categories.fetchAllCategories).mockResolvedValue([
      categoryRecord(),
      urduCategory(),
      categoryRecord({ id: "drama", name: "Drama" }),
    ]);
    const { user, dialog } = await openEdit("Fiction");

    await user.click(within(dialog).getByRole("combobox", { name: "Parent category" }));

    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "None (top level)",
      "Drama",
    ]);
  });

  it("an edit sends only what changed, and Save waits for a change", async () => {
    mocked(categories.updateCategory).mockResolvedValue(urduCategory());
    const { user, dialog } = await openEdit("Urdu novels");
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();

    await fill(user, dialog, "Description", "In Urdu");
    await save(user, dialog);

    await waitFor(() => {
      expect(categories.updateCategory).toHaveBeenCalledWith(URDU_ID, { description: "In Urdu" });
    });
  });

  it("shows a duplicate name on the name, keeping what was typed", async () => {
    const issue = "A category with this name already exists here.";
    mocked(categories.updateCategory).mockRejectedValue(fieldError("name", issue));
    const { user, dialog } = await openEdit("Urdu novels");

    await fill(user, dialog, "Name", "Drama");
    await save(user, dialog);

    const name = within(dialog).getByLabelText("Name");
    await waitFor(() => {
      expect(name).toHaveAccessibleDescription(issue);
    });
    expect(name).toHaveValue("Drama");
  });

  it("shows why a category still in use can't be deleted", async () => {
    mocked(categories.deleteCategory).mockRejectedValue(conflictError(CATEGORY_HAS_TITLES));
    const user = renderSection();

    await user.click(await screen.findByRole("button", { name: "Delete Fiction" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByText(CATEGORY_HAS_TITLES)).toBeInTheDocument();
  });

  it("deletes a category and closes the dialog", async () => {
    mocked(categories.deleteCategory).mockResolvedValue(undefined);
    const user = renderSection();

    await user.click(await screen.findByRole("button", { name: "Delete Urdu novels" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(categories.deleteCategory).toHaveBeenCalledWith(URDU_ID);
  });

  it("gives a role that only reads books no actions", async () => {
    asUser("library.book.view");
    renderSection();

    await screen.findByText(USER_LOADED);
    await screen.findByText("Urdu novels");
    expect(screen.queryByRole("button", { name: "Add category" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Fiction" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Fiction" })).not.toBeInTheDocument();
  });

  it("shows the empty state, and the reason when the list fails", async () => {
    mocked(categories.fetchCategoryPage).mockResolvedValueOnce(numberedPage([]));
    const user = renderSection();
    expect(await screen.findByText("No categories yet")).toBeInTheDocument();

    mocked(categories.fetchCategoryPage).mockRejectedValue(serverError());
    await pick(user, "Parent category", "Fiction");
    expect(await screen.findByText(/Something went wrong on our side/)).toBeInTheDocument();
  });
});
