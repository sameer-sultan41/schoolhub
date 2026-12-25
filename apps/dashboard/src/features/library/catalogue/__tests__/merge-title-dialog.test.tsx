import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  asUser,
  LIBRARIAN_KEYS,
  stubLibraryReads,
} from "@/features/library/__tests__/library-test-support";
import { Services, type BookTitleRecord } from "@/services";
import {
  conflictError,
  TITLE_ID,
  titleRecord,
} from "@/services/modules/library/__tests__/library-fixtures";
import { lastArg, mocked, numberedPage, urlParam } from "@/test-fixtures/list-screen";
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

const titles = Services.bookTitles;
const PRIDE = "Pride and Prejudice";
const KEPT_ID = "33333333-3333-4333-8333-333333333334";
const kept = () =>
  titleRecord({ id: KEPT_ID, title: "Pride & Prejudice", edition: "3rd", total_copies: 5 });
const MERGE_CONFLICT = "One of these titles was merged or deleted meanwhile. Reload and try again.";

/** Opens the merge dialog from the title's sheet. */
async function openMerge() {
  setUrl(`/library/catalogue?book=${TITLE_ID}`);
  renderWithProviders(<CatalogueSection />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Merge into another title" }));
  return { user, dialog: await screen.findByRole("dialog", { name: "Merge duplicate title" }) };
}

async function pickKept() {
  const { user, dialog } = await openMerge();
  await user.click(within(dialog).getByRole("button", { name: "Choose the title to keep" }));
  await user.click(await screen.findByRole("button", { name: /Pride & Prejudice/ }));
  return { user, dialog };
}

describe("merging titles", () => {
  beforeEach(() => {
    asUser(...LIBRARIAN_KEYS);
    stubLibraryReads();
    mocked(titles.mergeTitle).mockReset();
    mocked(titles.fetchTitlePage).mockResolvedValue(numberedPage([titleRecord(), kept()]));
    mocked(titles.fetchTitle).mockImplementation((id) =>
      Promise.resolve(id === KEPT_ID ? kept() : titleRecord()),
    );
  });

  it("names both titles, what moves and that it can't be undone before the merge", async () => {
    const { user, dialog } = await pickKept();

    expect(dialog).toHaveTextContent(`Title to remove: ${PRIDE}`);
    expect(dialog).toHaveTextContent("Title to keep: Pride & Prejudice");
    const warning = within(dialog).getByText(/can't be undone/);
    expect(warning).toHaveTextContent(`Every copy of "${PRIDE}" moves to "Pride & Prejudice"`);
    expect(warning).toHaveTextContent("it holds 3 copies now");
    expect(mocked(titles.mergeTitle)).not.toHaveBeenCalled();

    mocked(titles.mergeTitle).mockResolvedValue(kept());
    await user.click(within(dialog).getByRole("button", { name: "Merge titles" }));

    // The first id is the title that stays.
    await waitFor(() => {
      expect(mocked(titles.mergeTitle)).toHaveBeenCalledWith(KEPT_ID, TITLE_ID);
    });
    expect(await screen.findByRole("dialog", { name: "Pride & Prejudice" })).toBeInTheDocument();
    expect(urlParam("book")).toBe(KEPT_ID);
  });

  it("can't merge before a title is chosen, and never offers the title itself", async () => {
    const { user, dialog } = await openMerge();
    expect(within(dialog).getByRole("button", { name: "Merge titles" })).toBeDisabled();

    await user.click(within(dialog).getByRole("button", { name: "Choose the title to keep" }));

    expect(await screen.findByRole("button", { name: /Pride & Prejudice/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Pride and Prejudice.*Jane Austen/ }),
    ).not.toBeInTheDocument();
  });

  it("searches the whole catalogue for the title to keep", async () => {
    const { user, dialog } = await openMerge();
    await user.click(within(dialog).getByRole("button", { name: "Choose the title to keep" }));
    await user.type(await screen.findByLabelText("Search title, author or ISBN"), "austen");

    await waitFor(() => {
      expect(lastArg(mocked(titles.fetchTitlePage))).toMatchObject({ search: "austen", page: 1 });
    });
  });

  it("says when more titles match than are listed, and only then", async () => {
    mocked(titles.fetchTitlePage).mockImplementation(({ search }) =>
      Promise.resolve(numberedPage([titleRecord(), kept()], { totalPages: search ? 1 : 2 })),
    );
    const { user, dialog } = await openMerge();
    await user.click(within(dialog).getByRole("button", { name: "Choose the title to keep" }));

    expect(await screen.findByText(/Only the first match is shown/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Search title, author or ISBN"), "austen");

    await waitFor(() => {
      expect(screen.queryByText(/Only the first/)).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("button", { name: /Pride & Prejudice/ })).toBeInTheDocument();
    expect(screen.queryByText(/Only the first/)).not.toBeInTheDocument();
  });

  it("doesn't ask for more typing when only the title itself is unlisted", async () => {
    const page = numberedPage([kept()]);
    mocked(titles.fetchTitlePage).mockResolvedValue({
      ...page,
      pagination: { ...page.pagination, total_count: 2 },
    });
    const { user, dialog } = await openMerge();
    await user.click(within(dialog).getByRole("button", { name: "Choose the title to keep" }));

    expect(await screen.findByRole("button", { name: /Pride & Prejudice/ })).toBeInTheDocument();
    expect(screen.queryByText(/Only the first/)).not.toBeInTheDocument();
  });

  it("a refused merge shows the server's sentence and keeps the choice", async () => {
    mocked(titles.mergeTitle).mockRejectedValue(conflictError(MERGE_CONFLICT));
    const { user, dialog } = await pickKept();

    await user.click(within(dialog).getByRole("button", { name: "Merge titles" }));

    expect(await within(dialog).findByText(MERGE_CONFLICT)).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Title to keep: Pride & Prejudice");
    expect(within(dialog).getByRole("button", { name: "Merge titles" })).toBeEnabled();
  });

  it("a double click merges once", async () => {
    let finish: (title: BookTitleRecord) => void = () => {};
    mocked(titles.mergeTitle).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { user, dialog } = await pickKept();

    await user.dblClick(within(dialog).getByRole("button", { name: "Merge titles" }));
    await waitFor(() => {
      expect(mocked(titles.mergeTitle)).toHaveBeenCalled();
    });
    finish(kept());

    expect(await screen.findByRole("dialog", { name: "Pride & Prejudice" })).toBeInTheDocument();
    expect(mocked(titles.mergeTitle)).toHaveBeenCalledTimes(1);
  });

  it("isn't offered without the update key", async () => {
    asUser("library.book.view");
    setUrl(`/library/catalogue?book=${TITLE_ID}`);
    renderWithProviders(<CatalogueSection />);

    const sheet = await screen.findByRole("dialog", { name: PRIDE });
    expect(await within(sheet).findByText("ACC-000001")).toBeInTheDocument();
    expect(
      within(sheet).queryByRole("button", { name: "Merge into another title" }),
    ).not.toBeInTheDocument();
  });
});
