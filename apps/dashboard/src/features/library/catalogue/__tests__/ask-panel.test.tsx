import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { asUser, stubLibraryReads } from "@/features/library/__tests__/library-test-support";
import { ApiError, Services, type BookTitleAskResult } from "@/services";
import {
  FICTION_ID,
  serverError,
  titleRecord,
} from "@/services/modules/library/__tests__/library-fixtures";
import { mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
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

const askTitles = mocked(Services.bookTitles.askTitles);
const QUESTION = "novels on the shelf";
const FALLBACK = /AI couldn't read this question/;
const BUDGET = /close to its AI usage limit/;

function answer(overrides: Partial<BookTitleAskResult> = {}): BookTitleAskResult {
  return {
    filters: { search: null, category_id: FICTION_ID, language: null, available: true },
    results: [titleRecord({ title: "Emma" })],
    totalCount: 1,
    usedFallback: false,
    budgetWarning: false,
    ...overrides,
  };
}

async function openAsk() {
  renderWithProviders(<CatalogueSection />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: "Ask a question" }));
  return user;
}

async function ask() {
  const user = await openAsk();
  await user.type(screen.getByLabelText("What are you looking for?"), `${QUESTION}{Enter}`);
  return user;
}

describe("AI catalogue search", () => {
  beforeEach(() => {
    setUrl("/library/catalogue");
    asUser("library.book.view", "library.catalogue.query");
    stubLibraryReads();
    askTitles.mockReset();
  });

  it("shows the filters in words, the titles, and no notice for a normal answer", async () => {
    askTitles.mockResolvedValue(answer());
    await ask();

    const filters = within(await screen.findByRole("list", { name: "Read as" }));
    expect(filters.getByText("Category: Fiction")).toBeInTheDocument();
    expect(filters.getByText("Has an available copy")).toBeInTheDocument();
    const found = within(screen.getByRole("list", { name: "Titles found" }));
    expect(found.getByRole("button", { name: "Emma" })).toBeInTheDocument();
    expect(screen.getByText("1 title found")).toBeInTheDocument();
    expect(screen.queryByText(FALLBACK)).not.toBeInTheDocument();
    expect(screen.queryByText(BUDGET)).not.toBeInTheDocument();
    expect(askTitles.mock.calls[0]?.[0]).toBe(QUESTION);
  });

  it("AI fallback notice shown, and the budget warning with it", async () => {
    askTitles.mockResolvedValue(
      answer({
        filters: { search: QUESTION, category_id: null, language: null, available: null },
        usedFallback: true,
        budgetWarning: true,
      }),
    );
    await ask();

    expect(await screen.findByText(FALLBACK)).toBeInTheDocument();
    expect(screen.getByText(BUDGET)).toBeInTheDocument();
    expect(screen.getByText(`Words: ${QUESTION}`)).toBeInTheDocument();
  });

  it("says when only the first titles are shown", async () => {
    askTitles.mockResolvedValue(answer({ totalCount: 40 }));
    await ask();

    expect(await screen.findByText(/Showing the first 1 of 40 titles/)).toBeInTheDocument();
  });

  it("warns against names, and keeps the question out of the URL", async () => {
    askTitles.mockResolvedValue(answer());
    await ask();

    expect(await screen.findByRole("list", { name: "Titles found" })).toBeInTheDocument();
    expect(screen.getByLabelText("What are you looking for?")).toHaveAccessibleDescription(
      /don't include people's names/,
    );
    expect(window.location.search).toBe("");
  });

  it("a school with the feature off is told, and the ordinary search still works", async () => {
    askTitles.mockRejectedValue(
      new ApiError({
        code: "module_disabled",
        message: "Module 'ai.library_search' is not enabled for this tenant.",
        status: 403,
        url: "/book-titles:ask",
      }),
    );
    const user = await ask();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("You can still use search and filters.");
    expect(alert).not.toHaveTextContent("ai.library_search");
    await user.click(screen.getByRole("tab", { name: "Search and filters" }));
    expect(await screen.findByRole("textbox", { name: "Search" })).toBeInTheDocument();
    expect(await screen.findByText("Pride and Prejudice")).toBeInTheDocument();
  });

  it("a failed question stays in the field and can be asked again", async () => {
    askTitles.mockRejectedValueOnce(serverError()).mockResolvedValueOnce(answer());
    const user = await ask();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText("What are you looking for?")).toHaveValue(QUESTION);

    await user.click(screen.getByRole("button", { name: "Ask" }));

    expect(await screen.findByRole("button", { name: "Emma" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("pressing Enter twice asks once", async () => {
    let finish: (result: BookTitleAskResult) => void = () => {};
    askTitles.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const user = await openAsk();
    await user.type(
      screen.getByLabelText("What are you looking for?"),
      `${QUESTION}{Enter}{Enter}`,
    );
    expect(askTitles).toHaveBeenCalledTimes(1);

    finish(answer());
    expect(await screen.findByRole("button", { name: "Emma" })).toBeInTheDocument();
  });

  it("an answer with no titles says so", async () => {
    askTitles.mockResolvedValue(answer({ results: [], totalCount: 0 }));
    await ask();

    expect(await screen.findByText("No titles match")).toBeInTheDocument();
  });

  it("the answer is still there after a look at the list", async () => {
    askTitles.mockResolvedValue(answer());
    const user = await ask();
    await screen.findByRole("button", { name: "Emma" });

    await user.click(screen.getByRole("tab", { name: "Search and filters" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Emma" })).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole("tab", { name: "Ask a question" }));

    expect(screen.getByRole("button", { name: "Emma" })).toBeInTheDocument();
  });

  it("isn't offered without its key", async () => {
    asUser("library.book.view");
    renderWithProviders(
      <>
        <UserLoaded />
        <CatalogueSection />
      </>,
    );
    await screen.findByText(USER_LOADED);

    expect(await screen.findByText("Pride and Prejudice")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Ask a question" })).not.toBeInTheDocument();
  });
});
