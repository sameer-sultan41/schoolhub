import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services, type BookIssueRecord, type LibraryFineRecord } from "@/services";
import {
  ALL_MODULES_ON,
  AYESHA_ID,
  BILAL_ID,
  portalCatalogueTitle,
  portalChild,
  portalDashboard,
  portalLibraryFine,
  portalLoan,
} from "@/test-fixtures/portal";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

import { PortalLibrary } from "../portal-library";

const mockUseParams = jest.fn();

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return {
    ...testUtils.createNavigationMock(),
    useParams: () => mockUseParams() as unknown,
  };
});

jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    parentPortal: { fetchPortalDashboard: jest.fn() },
    bookIssues: { fetchBookIssuePage: jest.fn() },
    libraryFines: { fetchLibraryFinePage: jest.fn() },
    libraryCatalogue: { fetchLibraryCataloguePage: jest.fn() },
  },
}));

const mockUser = jest.mocked(Services.auth.fetchCurrentUser);
const mockDashboard = jest.mocked(Services.parentPortal.fetchPortalDashboard);
const mockLoans = jest.mocked(Services.bookIssues.fetchBookIssuePage);
const mockFines = jest.mocked(Services.libraryFines.fetchLibraryFinePage);
const mockCatalogue = jest.mocked(Services.libraryCatalogue.fetchLibraryCataloguePage);

const LIBRARY_KEYS: PermissionKey[] = [
  "library.issue.view",
  "library.fine.view",
  "library.book.view",
];

function onePage<T>(items: T[]) {
  return {
    items,
    pagination: { page: 1, page_size: 100, total_count: items.length, total_pages: 1 },
  };
}

/** Answers as the API does: the asked child's rows, of the asked status. */
function serve(loans: BookIssueRecord[], fines: LibraryFineRecord[] = []) {
  mockLoans.mockImplementation(({ studentId, status }) =>
    Promise.resolve(
      onePage(loans.filter((loan) => loan.student_id === studentId && loan.status === status)),
    ),
  );
  mockFines.mockImplementation(({ studentId }) =>
    Promise.resolve(onePage(fines.filter((fine) => fine.student_id === studentId))),
  );
}

const region = (name: string) => screen.findByRole("region", { name });

const lateLoan = portalLoan({
  id: "late",
  book_title: "Kim",
  issued_on: "2026-10-20",
  due_on: "2026-11-03",
  status: "overdue",
});
const returnedLoan = portalLoan({
  id: "returned",
  book_title: "Oliver Twist",
  issued_on: "2026-09-01",
  due_on: "2026-09-15",
  returned_on: "2026-09-14",
  status: "returned",
});
const lostLoan = portalLoan({
  id: "lost",
  book_title: "Treasure Island",
  issued_on: "2026-10-01",
  due_on: "2026-10-15",
  status: "lost",
});
const bilalLoan = portalLoan({
  id: "bilal",
  student_id: BILAL_ID,
  book_title: "Bilal's Atlas",
});

describe("PortalLibrary", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    setUrl(`/portal/${AYESHA_ID}/library`);
    mockUseParams.mockReturnValue({ studentId: AYESHA_ID });
    mockUser.mockResolvedValue(buildUser(LIBRARY_KEYS));
    mockDashboard.mockResolvedValue(portalDashboard());
    mockCatalogue.mockResolvedValue(onePage([]));
    serve([]);
  });

  it("lists the books on loan by due date, with a late one marked, apart from the past ones", async () => {
    serve([portalLoan(), lateLoan, returnedLoan, lostLoan]);

    renderWithClient(<PortalLibrary />);

    const current = await region("Books on loan");
    const [first, second, ...others] = await within(current).findAllByRole("listitem");
    expect(others).toHaveLength(0);
    expect(first).toHaveTextContent("Kim");
    expect(first).toHaveTextContent("due November 3rd, 2026");
    expect(first).toHaveTextContent("Overdue");
    expect(second).toHaveTextContent("The Secret Garden");
    expect(second).toHaveTextContent("On loan");

    const past = await within(await region("Past loans")).findAllByRole("listitem");
    expect(past).toHaveLength(2);
    expect(past[0]).toHaveTextContent("Treasure Island");
    expect(past[0]).toHaveTextContent("Lost");
    expect(past[1]).toHaveTextContent("Oliver Twist");
    expect(past[1]).toHaveTextContent("returned September 14th, 2026");
  });

  it("reads every page of the loans", async () => {
    mockLoans.mockImplementation(({ status, page = 1 }) =>
      Promise.resolve({
        items:
          status === "issued"
            ? [portalLoan({ id: `loan-${String(page)}`, book_title: `Book ${String(page)}` })]
            : [],
        pagination: {
          page,
          page_size: 1,
          total_count: status === "issued" ? 2 : 0,
          total_pages: status === "issued" ? 2 : 0,
        },
      }),
    );

    renderWithClient(<PortalLibrary />);

    expect(await screen.findByText("Book 1")).toBeInTheDocument();
    expect(screen.getByText("Book 2")).toBeInTheDocument();
  });

  it("asks for this child's rows only, so a brother's never show", async () => {
    serve(
      [portalLoan(), bilalLoan],
      [portalLibraryFine({ student_id: BILAL_ID, book_title: "Bilal's fine" })],
    );

    renderWithClient(<PortalLibrary />);

    expect(await screen.findByText("The Secret Garden")).toBeInTheDocument();
    expect(await screen.findByText("No library fines")).toBeInTheDocument();
    expect(screen.queryByText(/Bilal's/)).not.toBeInTheDocument();
    for (const [query] of [...mockLoans.mock.calls, ...mockFines.mock.calls]) {
      expect(query.studentId).toBe(AYESHA_ID);
    }
  });

  it("switching child refetches loans and never shows the previous child's rows", async () => {
    serve([portalLoan(), bilalLoan], [portalLibraryFine({ book_title: "Ayesha's fine" })]);
    const { rerender } = renderWithClient(<PortalLibrary />);
    expect(await screen.findByText("The Secret Garden")).toBeInTheDocument();
    expect(await screen.findByText("Ayesha's fine")).toBeInTheDocument();

    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    mockLoans.mockImplementation(async ({ status }) => {
      await held;
      return onePage(status === "issued" ? [bilalLoan] : []);
    });
    mockFines.mockImplementation(async () => {
      await held;
      return onePage([]);
    });
    mockUseParams.mockReturnValue({ studentId: BILAL_ID });
    rerender(<PortalLibrary />);

    await waitFor(() => {
      expect(mockLoans).toHaveBeenCalledWith(expect.objectContaining({ studentId: BILAL_ID }));
    });
    expect(mockFines).toHaveBeenCalledWith(expect.objectContaining({ studentId: BILAL_ID }));
    expect(screen.queryByText("The Secret Garden")).not.toBeInTheDocument();
    expect(screen.queryByText("Ayesha's fine")).not.toBeInTheDocument();

    answer();
    expect(await screen.findByText("Bilal's Atlas")).toBeInTheDocument();
  });

  it("shows each fine's amount and state, and links only a posted one to the fees", async () => {
    serve(
      [],
      [
        portalLibraryFine({ id: "pending", book_title: "Pending book" }),
        portalLibraryFine({ id: "posted", book_title: "Posted book", status: "posted" }),
        portalLibraryFine({ id: "paid", book_title: "Paid book", status: "paid" }),
        portalLibraryFine({ id: "waived", book_title: "Waived book", status: "waived" }),
      ],
    );

    renderWithClient(<PortalLibrary />);

    const rows = await within(await region("Library fines")).findAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Pending bookOverdue book60.00Pending",
      "Posted bookOverdue bookView fees60.00Added to fees",
      "Paid bookOverdue book60.00Paid",
      "Waived bookOverdue book60.00Waived",
    ]);
    expect(screen.getByRole("link", { name: "View fees" })).toHaveAttribute(
      "href",
      `/portal/${AYESHA_ID}/fees`,
    );
  });

  it("shows the running fine of a book that is still out as overdue, not as returned", async () => {
    serve(
      [lateLoan],
      [portalLibraryFine({ book_issue_id: lateLoan.id, book_title: "Kim", amount: "30.00" })],
    );

    renderWithClient(<PortalLibrary />);

    const loan = await within(await region("Books on loan")).findByRole("listitem");
    expect(loan).toHaveTextContent(/^Kim.*Overdue$/);
    const fine = await within(await region("Library fines")).findByRole("listitem");
    expect(fine).toHaveTextContent(/^KimOverdue book30\.00Pending$/);
    expect(await screen.findByText("No past loans")).toBeInTheDocument();
  });

  it("says each list is loading until its rows arrive, and never that it is empty", async () => {
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    mockLoans.mockImplementation(async ({ status }) => {
      await held;
      return onePage(status === "issued" ? [portalLoan()] : []);
    });
    mockFines.mockImplementation(async () => {
      await held;
      return onePage([]);
    });

    renderWithClient(<PortalLibrary />);

    for (const name of ["Books on loan", "Library fines", "Past loans"]) {
      expect(within(await region(name)).getByRole("status")).toHaveTextContent("Loading");
    }
    expect(screen.queryByText(/^No /)).not.toBeInTheDocument();

    answer();
    expect(await screen.findByText("The Secret Garden")).toBeInTheDocument();
    expect(await screen.findByText("No library fines")).toBeInTheDocument();
    expect(await screen.findByText("No past loans")).toBeInTheDocument();
    expect(screen.queryByText("Loading")).not.toBeInTheDocument();
  });

  it("shows a student their own library under their own login", async () => {
    mockUser.mockResolvedValue({
      ...buildUser(LIBRARY_KEYS),
      roles: [{ id: "role-1", slug: "student", name: "Student", is_custom: false, scope: "own" }],
      is_restricted_principal: true,
    });
    mockDashboard.mockResolvedValue(
      portalDashboard({ children: [portalChild(AYESHA_ID, "Ayesha", "Khan")] }),
    );
    serve([portalLoan(), bilalLoan], [portalLibraryFine({ book_title: "My fined book" })]);

    renderWithClient(<PortalLibrary />);

    expect(await screen.findByText("The Secret Garden")).toBeInTheDocument();
    expect(await screen.findByText("My fined book")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Search the library" })).toBeInTheDocument();
    expect(screen.queryByText("Bilal's Atlas")).not.toBeInTheDocument();
  });

  it("offers no fees link when the viewer has no fees page", async () => {
    mockDashboard.mockResolvedValue(
      portalDashboard({ modules: { ...ALL_MODULES_ON, fees: false } }),
    );
    serve([], [portalLibraryFine({ status: "posted" })]);

    renderWithClient(<PortalLibrary />);

    expect(await screen.findByText("Added to fees")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View fees" })).not.toBeInTheDocument();
  });

  it("says the library is not available, and asks for nothing, when the module is off", async () => {
    mockDashboard.mockResolvedValue(
      portalDashboard({ modules: { ...ALL_MODULES_ON, library: false } }),
    );

    renderWithClient(<PortalLibrary />);

    expect(await screen.findByText("The library isn't available")).toBeInTheDocument();
    expect(mockLoans).not.toHaveBeenCalled();
    expect(mockFines).not.toHaveBeenCalled();
  });

  it("leaves out the fines and the search for a viewer without their keys", async () => {
    mockUser.mockResolvedValue(buildUser(["library.issue.view"]));
    serve([portalLoan()]);

    renderWithClient(<PortalLibrary />);

    expect(await screen.findByText("The Secret Garden")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Library fines" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("region", { name: "Search the library" })).not.toBeInTheDocument();
  });

  it("says so when there are no loans and no fines", async () => {
    renderWithClient(<PortalLibrary />);

    expect(await screen.findByText("No books on loan")).toBeInTheDocument();
    expect(await screen.findByText("No past loans")).toBeInTheDocument();
    expect(await screen.findByText("No library fines")).toBeInTheDocument();
  });

  it("offers a retry when the fines fail, without losing the loans", async () => {
    serve([portalLoan()], [portalLibraryFine({ book_title: "Fined book" })]);
    mockFines.mockRejectedValueOnce(new Error("network down"));
    const user = userEvent.setup();

    renderWithClient(<PortalLibrary />);

    expect(await screen.findByText("The Secret Garden")).toBeInTheDocument();
    const fines = await region("Library fines");
    expect(await within(fines).findByText(/couldn't load the library fines/)).toBeInTheDocument();
    await user.click(within(fines).getByRole("button", { name: "Try again" }));

    expect(await within(fines).findByText("Fined book")).toBeInTheDocument();
  });

  it("offers a retry when the loans fail", async () => {
    mockLoans.mockRejectedValue(new Error("network down"));
    const user = userEvent.setup();

    renderWithClient(<PortalLibrary />);

    const current = await region("Books on loan");
    expect(await within(current).findByText(/couldn't load the library books/)).toBeInTheDocument();
    serve([portalLoan()]);
    await user.click(within(current).getByRole("button", { name: "Try again" }));

    expect(await within(current).findByText("The Secret Garden")).toBeInTheDocument();
  });
});

describe("the catalogue search", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    setUrl(`/portal/${AYESHA_ID}/library`);
    mockUseParams.mockReturnValue({ studentId: AYESHA_ID });
    mockUser.mockResolvedValue(buildUser(LIBRARY_KEYS));
    mockDashboard.mockResolvedValue(portalDashboard());
    serve([]);
  });

  it("starts with a prompt and asks for nothing", async () => {
    renderWithClient(<PortalLibrary />);

    expect(await screen.findByText("Look for a book")).toBeInTheDocument();
    expect(mockCatalogue).not.toHaveBeenCalled();
  });

  it("sends one request once typing stops, keeps the term in the URL and shows what is in", async () => {
    mockCatalogue.mockResolvedValue(
      onePage([
        portalCatalogueTitle({ subtitle: "A hidden subtitle" }),
        portalCatalogueTitle({ id: "out", title: "Star Atlas", available_copies: 0 }),
      ]),
    );
    const user = userEvent.setup();

    renderWithClient(<PortalLibrary />);
    await user.type(await screen.findByRole("textbox", { name: "Search library books" }), "atlas");

    const results = await screen.findByRole("list", { name: "Search results" });
    const [available, out] = within(results).getAllByRole("listitem");
    expect(available).toHaveTextContent(/^Atlas of the WorldM\. Rahman2 copies available$/);
    expect(out).toHaveTextContent("Not available now");
    expect(mockCatalogue.mock.calls).toEqual([[{ search: "atlas", page: 1, pageSize: 10 }]]);
    expect(window.location.search).toBe("?search=atlas");
  });

  it("opens a shared link on its own search, cut to the longest the API takes", async () => {
    setUrl(`/portal/${AYESHA_ID}/library?search=${"a".repeat(300)}`);
    mockCatalogue.mockResolvedValue(onePage([portalCatalogueTitle()]));

    renderWithClient(<PortalLibrary />);

    expect(await screen.findByText("Atlas of the World")).toBeInTheDocument();
    expect(mockCatalogue).toHaveBeenCalledWith(
      expect.objectContaining({ search: "a".repeat(255) }),
    );
  });

  it("moves through the result pages", async () => {
    setUrl(`/portal/${AYESHA_ID}/library?search=atlas`);
    mockCatalogue.mockImplementation(({ page = 1 }) =>
      Promise.resolve({
        items: [portalCatalogueTitle({ title: `Result ${String(page)}` })],
        pagination: { page, page_size: 10, total_count: 11, total_pages: 2 },
      }),
    );
    const user = userEvent.setup();

    renderWithClient(<PortalLibrary />);
    expect(await screen.findByText("Result 1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findByText("Result 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("says so when nothing matches", async () => {
    setUrl(`/portal/${AYESHA_ID}/library?search=zzz`);
    mockCatalogue.mockResolvedValue(onePage([]));

    renderWithClient(<PortalLibrary />);

    expect(await screen.findByText("Check the spelling, or try fewer words.")).toBeInTheDocument();
  });

  it("announces how many books were found, that none were, and a failure", async () => {
    setUrl(`/portal/${AYESHA_ID}/library?search=atlas`);
    mockCatalogue.mockImplementation(({ search }) => {
      if (search === "broken") return Promise.reject(new Error("network down"));
      return Promise.resolve(
        onePage(
          search === "atlas"
            ? [portalCatalogueTitle(), portalCatalogueTitle({ id: "two", title: "Star Atlas" })]
            : [],
        ),
      );
    });
    const user = userEvent.setup();

    renderWithClient(<PortalLibrary />);
    const search = await region("Search the library");
    // The first status is the announcement; a loading one comes after it.
    const announcement = within(search).getAllByRole("status")[0];

    await waitFor(() => {
      expect(announcement).toHaveTextContent("2 books found, page 1 of 1");
    });

    const box = within(search).getByRole("textbox", { name: "Search library books" });
    await user.clear(box);
    await user.type(box, "zzz");
    await waitFor(() => {
      expect(announcement).toHaveTextContent("No books found");
    });

    await user.clear(box);
    await user.type(box, "broken");
    await waitFor(() => {
      expect(announcement).toHaveTextContent(/couldn't search the library/);
    });
  });

  it("offers a retry when the search fails", async () => {
    setUrl(`/portal/${AYESHA_ID}/library?search=atlas`);
    mockCatalogue.mockRejectedValueOnce(new Error("network down"));
    mockCatalogue.mockResolvedValue(onePage([portalCatalogueTitle()]));
    const user = userEvent.setup();

    renderWithClient(<PortalLibrary />);
    const search = await region("Search the library");
    await user.click(await within(search).findByRole("button", { name: "Try again" }));

    expect(await within(search).findByText("Atlas of the World")).toBeInTheDocument();
  });
});
