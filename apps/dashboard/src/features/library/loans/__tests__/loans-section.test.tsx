import { screen, waitFor, within } from "@testing-library/react";

import {
  asUser,
  LIBRARIAN_KEYS,
  stubCirculationReads,
} from "@/features/library/__tests__/library-test-support";
import { renderSection } from "@/features/library/__tests__/library-section-render";
import { Services, type BookIssueRecord } from "@/services";
import {
  fieldError,
  LOAN_ID,
  loanRecord,
  MEMBER_ID,
  networkError,
} from "@/services/modules/library/__tests__/library-fixtures";
import { lastArg, mocked, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED } from "@/test-fixtures/user-loaded";
import { setUrl } from "@/test-utils";

import { LoansSection } from "../loans-section";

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

const loans = Services.bookIssues;
const RENEW = "Renew Pride and Prejudice, ACC-000001";
const MARK_LOST = "Mark lost Pride and Prejudice, ACC-000001";
const ADD_FINE = "Add fine for Pride and Prejudice, ACC-000001";
const MEMBER_FINES = "Fines of Ayesha Khan";

const listed = (overrides: Partial<BookIssueRecord>) => {
  mocked(loans.fetchBookIssuePage).mockResolvedValue(numberedPage([loanRecord(overrides)]));
};

const RETURNED = {
  status: "returned",
  returned_on: "2026-12-20",
  condition_on_return: "fair",
} as const;
const DAMAGED = { ...RETURNED, condition_on_return: "damaged" } as const;

describe("loans", () => {
  beforeEach(() => {
    setUrl("/library/loans");
    asUser(...LIBRARIAN_KEYS);
    stubCirculationReads();
  });

  it("lists who has each book, and keeps the status filter in the URL", async () => {
    const user = renderSection(<LoansSection />);
    await screen.findByText("Pride and Prejudice");
    expect(rowOf("Pride and Prejudice").getByText("Ayesha Khan")).toBeInTheDocument();

    await pick(user, "Loan status", "Overdue");

    expect(urlParam("status")).toBe("overdue");
    await waitFor(() => {
      expect(lastArg(mocked(loans.fetchBookIssuePage))).toMatchObject({ status: "overdue" });
    });
  });

  it("opens on one member's loans from their link, and shows every member's again", async () => {
    setUrl(`/library/loans?member=${MEMBER_ID}`);
    const user = renderSection(<LoansSection />);
    await screen.findByText("Pride and Prejudice");
    expect(lastArg(mocked(loans.fetchBookIssuePage))).toMatchObject({ memberId: MEMBER_ID });

    await user.click(screen.getByRole("button", { name: "Show all members" }));

    expect(urlParam("member")).toBeNull();
  });

  it("offers no renewal of an overdue loan", async () => {
    mocked(loans.fetchBookIssuePage).mockResolvedValue(
      numberedPage([loanRecord({ status: "overdue" })]),
    );
    renderSection(<LoansSection />);

    expect(await screen.findByRole("button", { name: MARK_LOST })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: RENEW })).not.toBeInTheDocument();
  });

  it("renews once under one key, kept for the retry after no answer", async () => {
    mocked(loans.renewLoan)
      .mockRejectedValueOnce(networkError())
      .mockResolvedValueOnce(loanRecord({ due_on: "2027-01-08", renewals_count: 1 }));
    const user = renderSection(<LoansSection />);
    await user.click(await screen.findByRole("button", { name: RENEW }));
    const dialog = await screen.findByRole("alertdialog", { name: "Renew Pride and Prejudice?" });

    await user.click(within(dialog).getByRole("button", { name: "Renew" }));
    await within(dialog).findByText(/could not reach the server/);
    await user.click(within(dialog).getByRole("button", { name: "Renew" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    const [first, second] = mocked(loans.renewLoan).mock.calls;
    expect(first?.[0]).toBe(LOAN_ID);
    expect(second).toEqual(first);
  });

  it("shows why a renewal was refused", async () => {
    const reason = "This loan has used all 2 of its renewals.";
    mocked(loans.renewLoan).mockRejectedValue(fieldError("non_field", reason));
    const user = renderSection(<LoansSection />);
    await user.click(await screen.findByRole("button", { name: RENEW }));
    const dialog = await screen.findByRole("alertdialog");

    await user.click(within(dialog).getByRole("button", { name: "Renew" }));

    expect(await within(dialog).findByText(reason)).toBeInTheDocument();
  });

  it("marks a loan lost after confirming", async () => {
    mocked(loans.markLoanLost).mockResolvedValue(loanRecord({ status: "lost" }));
    const user = renderSection(<LoansSection />);
    await user.click(await screen.findByRole("button", { name: MARK_LOST }));
    expect(loans.markLoanLost).not.toHaveBeenCalled();

    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Mark lost" }),
    );

    await waitFor(() => {
      expect(loans.markLoanLost).toHaveBeenCalledWith(LOAN_ID);
    });
  });

  it("adds a damage fine to a returned student loan, the amount as typed", async () => {
    listed(RETURNED);
    const user = renderSection(<LoansSection />);
    await user.click(await screen.findByRole("button", { name: ADD_FINE }));
    const dialog = await screen.findByRole("dialog");

    await user.type(within(dialog).getByLabelText("Amount"), "250.50");
    await user.click(within(dialog).getByRole("button", { name: "Add fine" }));

    await waitFor(() => {
      expect(Services.libraryFines.assessFine).toHaveBeenCalledWith({
        book_issue_id: LOAN_ID,
        fine_type: "damage",
        amount: "250.50",
      });
    });
  });

  it.each([
    ["lost", { status: "lost" }],
    ["returned damaged", DAMAGED],
  ] as const)("links a %s loan to its member's fines, one being drafted", async (_case, loan) => {
    listed(loan);
    renderSection(<LoansSection />);

    expect(await screen.findByRole("link", { name: MEMBER_FINES })).toHaveAttribute(
      "href",
      `/library/fines?member=${MEMBER_ID}`,
    );
    expect(screen.queryByRole("button", { name: ADD_FINE })).not.toBeInTheDocument();
  });

  it.each([
    ["a returned staff loan", { ...RETURNED, student_id: null }, LIBRARIAN_KEYS],
    ["a lost staff loan", { status: "lost", student_id: null }, LIBRARIAN_KEYS],
    ["a loan still out", { status: "issued" }, LIBRARIAN_KEYS],
    [
      "a returned loan without library.fine.create",
      RETURNED,
      LIBRARIAN_KEYS.filter((key) => key !== "library.fine.create"),
    ],
    [
      "a lost loan without library.fine.view",
      { status: "lost" },
      LIBRARIAN_KEYS.filter((key) => key !== "library.fine.view"),
    ],
  ] as const)("offers no fine on %s", async (_case, loan, keys) => {
    asUser(...keys);
    listed(loan);
    renderSection(<LoansSection />);

    await screen.findByText("Pride and Prejudice");
    await screen.findByText(USER_LOADED);
    expect(screen.queryByRole("button", { name: ADD_FINE })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: MEMBER_FINES })).not.toBeInTheDocument();
  });

  it.each([
    ["library.book.renew", RENEW, MARK_LOST],
    ["library.book.return", MARK_LOST, RENEW],
  ] as const)("without %s hides only its action", async (missing, hidden, shown) => {
    asUser(...LIBRARIAN_KEYS.filter((key) => key !== missing));
    renderSection(<LoansSection />);

    expect(await screen.findByRole("button", { name: shown })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: hidden })).not.toBeInTheDocument();
  });
});
