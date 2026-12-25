import type { ReactElement } from "react";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import {
  asUser,
  LIBRARIAN_KEYS,
  stubCirculationReads,
} from "@/features/library/__tests__/library-test-support";
import { renderSection } from "@/features/library/__tests__/library-section-render";
import {
  Services,
  type BookCopyRecord,
  type BookIssueRecord,
  type LibraryMemberRecord,
} from "@/services";
import {
  conflictError,
  COPY_ID,
  copyRecord,
  fieldError,
  LOAN_ID,
  loanRecord,
  MEMBER_ID,
  memberRecord,
  networkError,
} from "@/services/modules/library/__tests__/library-fixtures";
import { mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED } from "@/test-fixtures/user-loaded";
import { setMatchesMobile, setUrl } from "@/test-utils";

import { DeskSection } from "../desk-section";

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
const COPY_LABEL = "Copy barcode or accession number";
/** As `issue_copy` refuses them (`apps/library/circulation/services.py`). */
const NOT_AVAILABLE = "This copy is lost, not available.";
const SUSPENDED = "This membership is suspended.";

const RETURNED = {
  status: "returned",
  returned_on: "2026-12-20",
  condition_on_return: "fair",
} as const;

/** The desk's two halves by their titles: both have a copy box. */
function half(title: "Issue" | "Return") {
  const card = screen.getByText(title, { selector: "[data-slot=card-title]" });
  const root = card.closest<HTMLElement>("[data-slot=card]");
  if (!root) throw new Error(`no ${title} card`);
  return within(root);
}

const issueCopyBox = () => half("Issue").getByLabelText(COPY_LABEL);
const returnCopyBox = () => half("Return").getByLabelText(COPY_LABEL);

/** What the last `issueCopy` calls were sent: copy, body and key. */
const issueCalls = () => mocked(loans.issueCopy).mock.calls;

/** Opens the desk and scans the member's card. */
async function scanMember(page: ReactElement = <DeskSection />) {
  const user = renderSection(page);
  await user.type(await screen.findByLabelText("Member number"), "MEM-000001{Enter}");
  await screen.findByText("Ayesha Khan");
  await waitFor(() => {
    expect(issueCopyBox()).toHaveFocus();
  });
  return user;
}

/** Scans a copy to return, leaving the condition to choose. */
async function scanReturn() {
  const user = renderSection(<DeskSection />);
  await screen.findByLabelText("Member number");
  await user.type(returnCopyBox(), "ACC-000001{Enter}");
  await screen.findByRole("radiogroup", { name: "Condition" });
  return user;
}

/** A request answered only when the test says so. */
function unanswered<T>() {
  let answer: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    answer = resolve;
  });
  return {
    promise,
    answer: (value: T) => {
      answer(value);
    },
  };
}

describe("lending desk: issue", () => {
  beforeEach(() => {
    setUrl("/library/desk");
    asUser(...LIBRARIAN_KEYS);
    stubCirculationReads();
    mocked(loans.issueCopy).mockResolvedValue(loanRecord());
  });

  it("takes the focus to the member, then to the copy, and keeps the member for the next book", async () => {
    const user = renderSection(<DeskSection />);
    const memberBox = await screen.findByLabelText("Member number");
    await waitFor(() => {
      expect(memberBox).toHaveFocus();
    });

    await user.keyboard("MEM-000001{Enter}");
    await waitFor(() => {
      expect(issueCopyBox()).toHaveFocus();
    });
    await user.keyboard("ACC-000001{Enter}");
    expect(await screen.findByText(/^Issued ACC-000001, due/)).toBeInTheDocument();
    await waitFor(() => {
      expect(issueCopyBox()).toHaveValue("");
      expect(issueCopyBox()).not.toHaveAttribute("readonly");
    });
    expect(issueCopyBox()).toHaveFocus();

    mocked(Services.bookCopies.findCopyByCode).mockResolvedValue(copyRecord({ id: "copy-2" }));
    await user.keyboard("ACC-000002{Enter}");
    await waitFor(() => {
      expect(loans.issueCopy).toHaveBeenCalledTimes(2);
    });

    expect(Services.libraryMembers.findMemberByNumber).toHaveBeenCalledTimes(1);
    expect(issueCalls().map(([copyId, input]) => [copyId, input.memberId])).toEqual([
      [COPY_ID, MEMBER_ID],
      ["copy-2", MEMBER_ID],
    ]);
    expect(issueCalls()[1]?.[2]).not.toBe(issueCalls()[0]?.[2]);
  });

  it("double Enter sends one issue", async () => {
    let answer: (loan: BookIssueRecord) => void = () => undefined;
    mocked(loans.issueCopy).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const user = await scanMember();
    await user.type(issueCopyBox(), "ACC-000001");
    const form = issueCopyBox().closest("form");
    if (!form) throw new Error("no form");

    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => {
      expect(loans.issueCopy).toHaveBeenCalledTimes(1);
    });
    fireEvent.submit(form);
    answer(loanRecord());

    expect(await screen.findByText(/^Issued ACC-000001/)).toBeInTheDocument();
    expect(loans.issueCopy).toHaveBeenCalledTimes(1);
    expect(Services.bookCopies.findCopyByCode).toHaveBeenCalledTimes(1);
  });

  it("refused issue keeps the scanned member", async () => {
    mocked(loans.issueCopy).mockRejectedValue(fieldError("non_field", NOT_AVAILABLE));
    const user = await scanMember();

    await user.type(issueCopyBox(), "ACC-000001{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(NOT_AVAILABLE);
    expect(issueCopyBox()).toHaveAccessibleDescription(NOT_AVAILABLE);
    expect(screen.getByText("Ayesha Khan")).toBeInTheDocument();
    // The refused code is selected, so the next scan replaces it.
    await waitFor(() => {
      const box = issueCopyBox() as HTMLInputElement;
      expect([box.selectionStart, box.selectionEnd]).toEqual([0, "ACC-000001".length]);
    });
  });

  it("shows why the member may not borrow beside the scan box", async () => {
    mocked(loans.issueCopy).mockRejectedValue(fieldError("member_id", SUSPENDED));
    const user = await scanMember();

    await user.type(issueCopyBox(), "ACC-000001{Enter}");

    await waitFor(() => {
      expect(issueCopyBox()).toHaveAccessibleDescription(SUSPENDED);
    });
  });

  it("a retry after no answer keeps its key; one after a refusal takes a new key", async () => {
    mocked(loans.issueCopy)
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(fieldError("non_field", NOT_AVAILABLE))
      .mockResolvedValueOnce(loanRecord());
    const user = await scanMember();
    await user.type(issueCopyBox(), "ACC-000001{Enter}");
    await screen.findByText(/could not reach the server/);

    await user.click(await half("Issue").findByRole("button", { name: "Issue" }));
    await screen.findByText(NOT_AVAILABLE);
    await user.click(await half("Issue").findByRole("button", { name: "Issue" }));
    await screen.findByText(/^Issued ACC-000001/);

    const [first, second, third] = issueCalls().map(([, , key]) => key);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it.each([
    ["went through", () => mocked(loans.returnLoan).mockResolvedValue(loanRecord(RETURNED))],
    ["got no answer", () => mocked(loans.returnLoan).mockRejectedValue(networkError())],
  ])("a copy issued again after its return %s takes a new key", async (_case, stubReturn) => {
    stubReturn();
    mocked(loans.issueCopy).mockRejectedValueOnce(networkError());
    const user = await scanMember();
    await user.type(issueCopyBox(), "ACC-000001{Enter}");
    await half("Issue").findByText(/could not reach the server/);

    await user.type(returnCopyBox(), "ACC-000001{Enter}");
    await user.click(await half("Return").findByRole("radio", { name: "Good" }));
    await user.click(half("Return").getByRole("button", { name: "Return book" }));
    await half("Return").findByText(/^Returned ACC-000001|could not reach the server/);
    await user.click(half("Issue").getByRole("button", { name: "Issue" }));
    await screen.findByText(/^Issued ACC-000001/);

    const [first, second] = issueCalls();
    expect(second?.slice(0, 2)).toEqual(first?.slice(0, 2));
    expect(second?.[2]).not.toBe(first?.[2]);
  });

  describe("while the copy's return is unanswered", () => {
    /** An unanswered issue, then the return of its copy ready to send; it is never answered. */
    async function readyReturn() {
      mocked(loans.returnLoan).mockReturnValue(new Promise(() => undefined));
      mocked(loans.issueCopy).mockRejectedValueOnce(networkError());
      const user = await scanMember();
      await user.type(issueCopyBox(), "ACC-000001{Enter}");
      await half("Issue").findByText(/could not reach the server/);
      await user.type(returnCopyBox(), "ACC-000001{Enter}");
      await user.click(await half("Return").findByRole("radio", { name: "Good" }));
      return user;
    }

    async function sendReturn(user: Awaited<ReturnType<typeof readyReturn>>) {
      await user.click(half("Return").getByRole("button", { name: "Return book" }));
      await waitFor(() => {
        expect(loans.returnLoan).toHaveBeenCalledTimes(1);
      });
    }

    it("issuing it again takes a new key", async () => {
      const user = await readyReturn();
      await sendReturn(user);

      await user.click(half("Issue").getByRole("button", { name: "Issue" }));
      await screen.findByText(/^Issued ACC-000001/);

      expect(issueCalls()[1]?.[2]).not.toBe(issueCalls()[0]?.[2]);
    });

    it("an issue still looking the copy up takes a new key too", async () => {
      const user = await readyReturn();
      let answerLookup: (copy: BookCopyRecord) => void = () => undefined;
      mocked(Services.bookCopies.findCopyByCode).mockReturnValueOnce(
        new Promise((resolve) => {
          answerLookup = resolve;
        }),
      );
      await user.click(half("Issue").getByRole("button", { name: "Issue" }));
      await sendReturn(user);
      expect(loans.issueCopy).toHaveBeenCalledTimes(1);

      answerLookup(copyRecord());
      await screen.findByText(/^Issued ACC-000001/);

      expect(issueCalls()[1]?.[2]).not.toBe(issueCalls()[0]?.[2]);
    });
  });

  it("reads out the member it found, with their status", async () => {
    const user = renderSection(<DeskSection />);
    const memberBox = await screen.findByLabelText("Member number");
    const [region] = half("Issue").getAllByRole("status");
    expect(region).toBeEmptyDOMElement();

    await user.type(memberBox, "MEM-000001{Enter}");

    await waitFor(() => {
      expect(region).toHaveTextContent(/Ayesha Khan.*MEM-000001.*Active/);
    });
  });

  it("an unknown member or copy is said to be unknown, and nothing is issued", async () => {
    mocked(Services.libraryMembers.findMemberByNumber).mockResolvedValueOnce(null);
    mocked(Services.bookCopies.findCopyByCode).mockResolvedValue(null);
    const user = renderSection(<DeskSection />);

    await user.type(await screen.findByLabelText("Member number"), "MEM-9{Enter}");
    expect(await screen.findByText("No member has this number.")).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Member number"));
    await user.type(screen.getByLabelText("Member number"), "MEM-000001{Enter}");
    await screen.findByText("Ayesha Khan");
    await user.type(issueCopyBox(), "ACC-9{Enter}");

    expect(
      await screen.findByText("No copy has this barcode or accession number."),
    ).toBeInTheDocument();
    expect(loans.issueCopy).not.toHaveBeenCalled();
  });

  it("a blank scan asks for nothing", async () => {
    const user = await scanMember();

    await user.type(issueCopyBox(), "   {Enter}");
    await user.clear(issueCopyBox());
    await user.type(issueCopyBox(), "ACC-000001{Enter}");

    await screen.findByText(/^Issued ACC-000001/);
    expect(mocked(Services.bookCopies.findCopyByCode).mock.calls).toEqual([["ACC-000001"]]);
  });

  it("a different due date needs its reason, and both are sent", async () => {
    const user = await scanMember();
    fireEvent.change(screen.getByLabelText("Different due date"), {
      target: { value: "2027-01-31" },
    });
    await user.type(issueCopyBox(), "ACC-000001{Enter}");
    expect(await screen.findByText("Say why this due date is different.")).toBeInTheDocument();
    expect(loans.issueCopy).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Reason for the date"), "Exam project{Enter}");

    await waitFor(() => {
      expect(issueCalls()[0]?.[1]).toEqual({
        memberId: MEMBER_ID,
        override: { dueOn: "2027-01-31", reason: "Exam project" },
      });
    });
  });

  it("Next member clears the member and returns to the member box", async () => {
    const user = await scanMember();

    await user.click(screen.getByRole("button", { name: "Next member" }));

    const memberBox = await screen.findByLabelText("Member number");
    expect(memberBox).toHaveValue("");
    await waitFor(() => {
      expect(memberBox).toHaveFocus();
    });
    expect(screen.queryByText("Ayesha Khan")).not.toBeInTheDocument();
  });
});

describe("lending desk: return", () => {
  beforeEach(() => {
    setUrl("/library/desk");
    asUser(...LIBRARIAN_KEYS);
    stubCirculationReads();
    mocked(loans.returnLoan).mockResolvedValue(loanRecord(RETURNED));
  });

  it("asks for the condition, choosing none itself, then returns and readies the next scan", async () => {
    const user = await scanReturn();
    for (const radio of screen.getAllByRole("radio")) expect(radio).not.toBeChecked();

    await user.click(screen.getByRole("button", { name: "Return book" }));
    expect(
      await screen.findByText("Choose the condition the book came back in."),
    ).toBeInTheDocument();
    expect(loans.returnLoan).not.toHaveBeenCalled();

    await user.click(screen.getByRole("radio", { name: "Fair" }));
    await user.click(screen.getByRole("button", { name: "Return book" }));

    expect(await screen.findByText("Returned ACC-000001.")).toBeInTheDocument();
    expect(loans.returnLoan).toHaveBeenCalledWith(LOAN_ID, "fair", expect.any(String));
    await waitFor(() => {
      expect(returnCopyBox()).toHaveFocus();
    });
  });

  it("reads out the loan it found", async () => {
    const user = renderSection(<DeskSection />);
    await screen.findByLabelText("Member number");
    const [region] = half("Return").getAllByRole("status");
    expect(region).toBeEmptyDOMElement();

    await user.type(returnCopyBox(), "ACC-000001{Enter}");

    await waitFor(() => {
      expect(region).toHaveTextContent(/Pride and Prejudice.*ACC-000001.*Ayesha Khan/);
    });
  });

  it("a copy nobody has is said not to be on loan", async () => {
    mocked(loans.fetchOpenLoan).mockResolvedValue(null);
    const user = renderSection(<DeskSection />);
    await screen.findByLabelText("Member number");

    await user.type(returnCopyBox(), "ACC-000001{Enter}");

    expect(await screen.findByText("This copy is not on loan.")).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("a refused return keeps the loan and the chosen condition", async () => {
    const reason = "This loan is already returned. Reload to see it.";
    mocked(loans.returnLoan).mockRejectedValue(conflictError(reason));
    const user = await scanReturn();

    await user.click(screen.getByRole("radio", { name: "Damaged" }));
    await user.click(screen.getByRole("button", { name: "Return book" }));

    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Damaged" })).toBeChecked();
  });
});

describe("lending desk: a scan that comes too early", () => {
  const SCAN_AGAIN = "That scan was not used. Scan it again.";
  const findCopy = Services.bookCopies.findCopyByCode;

  /** The codes looked up, in order. */
  const lookedUp = () => mocked(findCopy).mock.calls.map(([code]) => code);

  /** When every key is typed. It stands still, so a slow run never looks like a pause. */
  let now = 0;
  let clock: jest.SpyInstance;

  beforeEach(() => {
    now = 10_000;
    clock = jest.spyOn(Event.prototype, "timeStamp", "get").mockImplementation(() => now);
    setUrl("/library/desk");
    asUser(...LIBRARIAN_KEYS);
    stubCirculationReads();
    mocked(loans.issueCopy).mockResolvedValue(loanRecord());
    mocked(loans.returnLoan).mockResolvedValue(loanRecord(RETURNED));
  });

  afterEach(() => {
    clock.mockRestore();
  });

  /** Scans a book whose issue stays unanswered; the box is waiting when this returns. */
  async function scanUnansweredIssue(page?: ReactElement) {
    const issue = unanswered<BookIssueRecord>();
    mocked(loans.issueCopy).mockReturnValueOnce(issue.promise);
    const user = await scanMember(page);
    await user.keyboard("ACC-000001{Enter}");
    await waitFor(() => {
      expect(loans.issueCopy).toHaveBeenCalledTimes(1);
    });
    return { user, issue };
  }

  it("a copy scanned as the member is found is refused whole, then taken when scanned again", async () => {
    const lookup = unanswered<LibraryMemberRecord>();
    mocked(Services.libraryMembers.findMemberByNumber).mockReturnValueOnce(lookup.promise);
    const user = renderSection(<DeskSection />);
    await waitFor(() => {
      expect(screen.getByLabelText("Member number")).toHaveFocus();
    });
    await user.keyboard("MEM-000001{Enter}");

    await user.keyboard("ACC-000");
    lookup.answer(memberRecord());
    await waitFor(() => {
      expect(issueCopyBox()).toHaveFocus();
    });
    await user.keyboard("518{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent(SCAN_AGAIN);
    expect(issueCopyBox()).toHaveValue("");
    expect(issueCopyBox()).toHaveFocus();
    expect(findCopy).not.toHaveBeenCalled();

    await user.keyboard("ACC-000518{Enter}");
    await screen.findByText(/^Issued/);
    expect(lookedUp()).toEqual(["ACC-000518"]);
    expect(screen.queryByText(SCAN_AGAIN)).not.toBeInTheDocument();
  });

  it.each([
    ["Enter", "{Enter}"],
    ["Tab, then the button", "{Tab}{Enter}"],
  ])("a copy scanned during an issue is refused whole, ending with %s", async (_end, end) => {
    const { user, issue } = await scanUnansweredIssue();

    await user.keyboard("ACC-000");
    issue.answer(loanRecord());
    await screen.findByText(/^Issued/);
    await waitFor(() => {
      expect(issueCopyBox()).not.toHaveAttribute("readonly");
    });
    await user.keyboard(`518${end}`);

    expect(screen.getByRole("alert")).toHaveTextContent(SCAN_AGAIN);
    expect(issueCopyBox()).toHaveValue("");
    expect(issueCopyBox()).toHaveFocus();
    expect(lookedUp()).toEqual(["ACC-000001"]);
  });

  it("the end of a code that nothing ended is refused from the button too", async () => {
    const { user, issue } = await scanUnansweredIssue();

    await user.keyboard("ACC-000");
    issue.answer(loanRecord());
    await screen.findByText(/^Issued/);
    await waitFor(() => {
      expect(issueCopyBox()).not.toHaveAttribute("readonly");
    });
    await user.keyboard("518");
    await user.click(half("Issue").getByRole("button", { name: "Issue" }));

    expect(issueCopyBox()).toHaveValue("");
    expect(lookedUp()).toEqual(["ACC-000001"]);
  });

  it("a click between the two parts of a cut code does not make the rest whole", async () => {
    const { user, issue } = await scanUnansweredIssue();

    await user.keyboard("ACC-000");
    issue.answer(loanRecord());
    await screen.findByText(/^Issued/);
    await waitFor(() => {
      expect(issueCopyBox()).not.toHaveAttribute("readonly");
    });
    await user.click(issueCopyBox());
    await user.keyboard("518{Enter}");

    expect(issueCopyBox()).toHaveValue("");
    expect(lookedUp()).toEqual(["ACC-000001"]);
  });

  it("after a pause, a code is a new one", async () => {
    const { user, issue } = await scanUnansweredIssue();

    await user.keyboard("ACC-000");
    issue.answer(loanRecord());
    await screen.findByText(/^Issued/);
    await waitFor(() => {
      expect(issueCopyBox()).not.toHaveAttribute("readonly");
    });
    now += 1000;
    await user.keyboard("ACC-000518{Enter}");

    await waitFor(() => {
      expect(lookedUp()).toEqual(["ACC-000001", "ACC-000518"]);
    });
  });

  it.each([
    ["Alt", "{Alt>}@{/Alt}"],
    ["AltGr on Windows", "{Control>}{Alt>}{AltGraph>}@{/AltGraph}{/Alt}{/Control}"],
  ])("a lost character typed with %s counts", async (_key, character) => {
    const { user, issue } = await scanUnansweredIssue();

    await user.keyboard(character);
    issue.answer(loanRecord());
    await screen.findByText(/^Issued/);
    await waitFor(() => {
      expect(issueCopyBox()).not.toHaveAttribute("readonly");
    });
    await user.keyboard("518{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent(SCAN_AGAIN);
    expect(lookedUp()).toEqual(["ACC-000001"]);
  });

  it("a copy whose first keys went to a control outside the desk is refused whole", async () => {
    const { user, issue } = await scanUnansweredIssue(
      <>
        <button type="button">Top bar</button>
        <DeskSection />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Top bar" }));

    await user.keyboard("ACC-000");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    issue.answer(loanRecord());
    await waitFor(() => {
      expect(issueCopyBox()).toHaveFocus();
    });
    await waitFor(() => {
      expect(issueCopyBox()).not.toHaveAttribute("readonly");
    });
    await user.keyboard("518{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent(SCAN_AGAIN);
    expect(issueCopyBox()).toHaveValue("");
    expect(lookedUp()).toEqual(["ACC-000001"]);
  });

  it("an answer leaves the focus in a text field outside the desk", async () => {
    const { user, issue } = await scanUnansweredIssue(
      <>
        <input aria-label="Search" />
        <DeskSection />
      </>,
    );
    const search = screen.getByRole("textbox", { name: "Search" });
    await user.click(search);

    await user.keyboard("Aye");
    issue.answer(loanRecord());
    await screen.findByText(/^Issued/);
    await user.keyboard("sha");

    expect(search).toHaveFocus();
    expect(search).toHaveValue("Ayesha");
    expect(issueCopyBox()).toHaveValue("");
  });

  it("a member scanned before the boxes appear is refused whole", async () => {
    const viewer = await Services.auth.fetchCurrentUser();
    const load = unanswered<typeof viewer>();
    mocked(Services.auth.fetchCurrentUser).mockReturnValue(load.promise);
    const user = renderSection(<DeskSection />);
    await screen.findByText("Checking your permissions…");

    await user.keyboard("MEM-000");
    load.answer(viewer);
    await waitFor(() => {
      expect(screen.getByLabelText("Member number")).toHaveFocus();
    });
    await user.keyboard("001{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent(SCAN_AGAIN);
    expect(screen.getByLabelText("Member number")).toHaveValue("");
    expect(Services.libraryMembers.findMemberByNumber).not.toHaveBeenCalled();
  });

  it("a refusal that comes while the user is at the return box empties the issue box", async () => {
    const lookup = unanswered<BookCopyRecord | null>();
    mocked(findCopy).mockReturnValueOnce(lookup.promise);
    const user = await scanMember();
    await user.keyboard("ACC-000001{Enter}");
    await user.click(returnCopyBox());

    lookup.answer(null);

    expect(
      await half("Issue").findByText("No copy has this barcode or accession number."),
    ).toBeInTheDocument();
    expect(returnCopyBox()).toHaveFocus();
    expect(issueCopyBox()).toHaveValue("");
  });

  it("a whole scan during a request is said to be lost; a second Enter alone is not", async () => {
    const { user, issue } = await scanUnansweredIssue();

    await user.keyboard("{Enter}");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.keyboard("ACC-000002{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(SCAN_AGAIN);

    issue.answer(loanRecord());
    await screen.findByText(/^Issued/);
    expect(loans.issueCopy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent(SCAN_AGAIN);
  });

  it("the late Enter of a lost scan does not send the refused code again", async () => {
    const lookup = unanswered<BookCopyRecord | null>();
    mocked(findCopy).mockReturnValueOnce(lookup.promise);
    const user = await scanMember();
    await user.keyboard("ACC-000001{Enter}");

    await user.keyboard("ACC-000002");
    lookup.answer(null);
    await screen.findByText("No copy has this barcode or accession number.");
    await waitFor(() => {
      expect(issueCopyBox()).not.toHaveAttribute("readonly");
    });
    await user.keyboard("{Enter}");

    expect(lookedUp()).toEqual(["ACC-000001"]);
  });

  it("a copy typed again by hand after a cut one is taken", async () => {
    const { user, issue } = await scanUnansweredIssue();
    await user.keyboard("ACC-000");
    issue.answer(loanRecord());
    await screen.findByText(/^Issued/);
    await waitFor(() => {
      expect(issueCopyBox()).not.toHaveAttribute("readonly");
    });
    await user.keyboard("518");

    await user.clear(issueCopyBox());
    await user.type(issueCopyBox(), "ACC-000518{Enter}");

    await waitFor(() => {
      expect(lookedUp()).toEqual(["ACC-000001", "ACC-000518"]);
    });
  });

  it("the end of a copy scanned while a loan is looked up chooses no condition", async () => {
    const lookup = unanswered<BookIssueRecord>();
    mocked(loans.fetchOpenLoan).mockReturnValueOnce(lookup.promise);
    const user = renderSection(<DeskSection />);
    await screen.findByLabelText("Member number");
    await user.type(returnCopyBox(), "ACC-000001{Enter}");

    await user.keyboard("ACC");
    lookup.answer(loanRecord());
    await waitFor(() => {
      expect(screen.getByRole("radio", { name: "Good" })).toHaveFocus();
    });
    await user.keyboard(" 518{Enter}");

    for (const radio of screen.getAllByRole("radio")) expect(radio).not.toBeChecked();
    expect(screen.getByRole("alert")).toHaveTextContent(SCAN_AGAIN);
    // On its own, a space still chooses.
    await user.keyboard(" ");
    expect(screen.getByRole("radio", { name: "Good" })).toBeChecked();
  });

  it("a copy scanned while a return is sent is refused whole", async () => {
    const sent = unanswered<BookIssueRecord>();
    mocked(loans.returnLoan).mockReturnValueOnce(sent.promise);
    const user = await scanReturn();
    await user.click(screen.getByRole("radio", { name: "Fair" }));
    await user.click(screen.getByRole("button", { name: "Return book" }));
    expect(screen.getByRole("radio", { name: "Fair" })).toHaveFocus();

    await user.keyboard("ACC-000");
    sent.answer(loanRecord(RETURNED));
    await waitFor(() => {
      expect(returnCopyBox()).toHaveFocus();
    });
    await user.keyboard("518{Enter}");

    expect(screen.getByRole("alert")).toHaveTextContent(SCAN_AGAIN);
    expect(returnCopyBox()).toHaveValue("");
    expect(lookedUp()).toEqual(["ACC-000001"]);
  });

  it("an issue answered during a scan at the return box leaves that scan whole", async () => {
    const { user, issue } = await scanUnansweredIssue();
    await user.click(returnCopyBox());

    await user.keyboard("ACC-000");
    issue.answer(loanRecord());
    await screen.findByText(/^Issued/);
    expect(returnCopyBox()).toHaveFocus();
    await user.keyboard("518{Enter}");

    await waitFor(() => {
      expect(lookedUp()).toEqual(["ACC-000001", "ACC-000518"]);
    });
    expect(loans.issueCopy).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(SCAN_AGAIN)).not.toBeInTheDocument();
  });

  it("a member found during a scan at the return box leaves that scan whole", async () => {
    const lookup = unanswered<LibraryMemberRecord>();
    mocked(Services.libraryMembers.findMemberByNumber).mockReturnValueOnce(lookup.promise);
    const user = renderSection(<DeskSection />);
    await user.type(await screen.findByLabelText("Member number"), "MEM-000001{Enter}");
    await user.click(returnCopyBox());

    await user.keyboard("ACC-000");
    lookup.answer(memberRecord());
    await screen.findByText("Ayesha Khan");
    await user.keyboard("518{Enter}");

    await waitFor(() => {
      expect(loans.fetchOpenLoan).toHaveBeenCalledTimes(1);
    });
    expect(lookedUp()).toEqual(["ACC-000518"]);
    expect(loans.issueCopy).not.toHaveBeenCalled();
  });
});

describe("lending desk: who may do what", () => {
  beforeEach(() => {
    setUrl("/library/desk");
    stubCirculationReads();
  });

  afterEach(() => {
    setMatchesMobile(false);
  });

  it("hides the return without library.book.return", async () => {
    asUser(...LIBRARIAN_KEYS.filter((key) => key !== "library.book.return"));
    renderSection(<DeskSection />);

    expect(await screen.findByLabelText("Member number")).toBeInTheDocument();
    await screen.findByText(USER_LOADED);
    expect(screen.queryByLabelText(COPY_LABEL)).not.toBeInTheDocument();
  });

  it("hides the issue without library.book.issue, and the return box takes the focus", async () => {
    asUser(...LIBRARIAN_KEYS.filter((key) => key !== "library.book.issue"));
    renderSection(<DeskSection />);

    const box = await screen.findByLabelText(COPY_LABEL);
    await waitFor(() => {
      expect(box).toHaveFocus();
    });
    expect(screen.queryByLabelText("Member number")).not.toBeInTheDocument();
  });

  it("says so to a viewer who may do neither", async () => {
    asUser("library.book.view", "library.member.view", "library.issue.view");
    renderSection(<DeskSection />);

    expect(await screen.findByText("The desk is not open to you")).toBeInTheDocument();
    expect(screen.queryByLabelText("Member number")).not.toBeInTheDocument();
  });

  it("says it is checking until the viewer has loaded", async () => {
    mocked(Services.auth.fetchCurrentUser).mockReturnValue(new Promise(() => undefined));
    renderSection(<DeskSection />);

    expect(await screen.findByText("Checking your permissions…")).toBeInTheDocument();
    expect(screen.queryByText("The desk is not open to you")).not.toBeInTheDocument();
  });

  it("says when the viewer could not be loaded, and opens after a retry", async () => {
    mocked(Services.auth.fetchCurrentUser).mockRejectedValueOnce(networkError());
    const user = renderSection(<DeskSection />);
    expect(await screen.findByText(/^Your permissions couldn't be loaded/)).toBeInTheDocument();

    asUser(...LIBRARIAN_KEYS);
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByLabelText("Member number")).toBeInTheDocument();
  });

  it("issues on a phone too", async () => {
    setMatchesMobile(true);
    asUser(...LIBRARIAN_KEYS);
    mocked(loans.issueCopy).mockResolvedValue(loanRecord());
    const user = await scanMember();

    await user.type(issueCopyBox(), "ACC-000001");
    await user.click(half("Issue").getByRole("button", { name: "Issue" }));

    expect(await screen.findByText(/^Issued ACC-000001/)).toBeInTheDocument();
  });
});
