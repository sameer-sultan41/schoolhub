import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError } from "@schoolhub/api-client";
import { Services } from "@/services";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithProviders, setUrl, watchForAddedText } from "@/test-utils";

import { StaffDirectoryTable } from "../staff-directory-table";

// Search, status, sort, page and hidden columns live in the URL; this keeps one in memory.
jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

// `StaffFormDialog` (Edit) and `ExitStaffDialog` (Exit / bulk Exit selected) both render
// from this table now, and each calls some of `fetchCampuses`/`fetchDepartments`/
// `fetchDesignations`/`fetchStaffDirectory` from their own gated (`enabled: open`)
// `useQuery` calls — never invoked until a dialog actually opens, but the mock object
// itself needs these present (resolved to empty arrays) or a test crashes with "not a
// function" the moment a dialog opens. `exitStaff` backs the Exit/"Exit selected" flow.
// `fetchStaffById` backs the edit pre-fill and the row-click detail sheet.
jest.mock("@/services", () => ({
  // The real class: components `instanceof`-check it, and tests build `new ApiError(...)`.
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    dashboard: {
      fetchCampuses: jest.fn().mockResolvedValue([]),
      fetchDepartments: jest.fn().mockResolvedValue([]),
      fetchDesignations: jest.fn().mockResolvedValue([]),
    },
    staff: {
      fetchStaffPage: jest.fn(),
      fetchStaffDirectory: jest.fn().mockResolvedValue([]),
      exitStaff: jest.fn(),
      deleteStaff: jest.fn(),
      fetchStaffById: jest.fn().mockResolvedValue({
        id: "st-1",
        employee_number: "EMP-0231",
        first_name: "Ayesha",
        last_name: "Khan",
        gender: null,
        date_of_birth: null,
        photo_file_id: null,
        photo_url: null,
        staff_type: "teaching",
        campus_id: "c-1",
        department_id: null,
        designation_id: null,
        designation_name: null,
        reports_to_staff_id: null,
        employment_type: null,
        employment_status: "active",
        joining_date: "2022-01-01",
        email: null,
        phone: "000",
        national_id: null,
        public_bio: null,
        address: null,
        sensitive_fields_visible: true,
        login_email: null,
        can_reset_mfa: false,
      }),
    },
  },
}));

// Both dialogs toast on save/exit. `warning` must be stubbed: ExitStaffDialog calls it on a
// partial failure, and an undefined call there would hide the failure list under test.
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

const mockFetchStaffPage = Services.staff.fetchStaffPage as jest.MockedFunction<
  typeof Services.staff.fetchStaffPage
>;
const mockFetchCurrentUser = Services.auth.fetchCurrentUser as jest.MockedFunction<
  typeof Services.auth.fetchCurrentUser
>;
const mockDeleteStaff = Services.staff.deleteStaff as jest.MockedFunction<
  typeof Services.staff.deleteStaff
>;
const mockExitStaff = Services.staff.exitStaff as jest.MockedFunction<
  typeof Services.staff.exitStaff
>;

/**
 * Disambiguates a popover's own trigger button from a same-named sortable column
 * header button — both can share an identical accessible name (the Status popover
 * trigger and the "Status" column's own sort-toggle button both compute to just
 * "Status", since `DataGridColumnHeader` is called with `title="Status"` and no
 * `icon`, whose only other content is an `aria-hidden` sort-direction icon). Only the
 * popover trigger carries `aria-haspopup="dialog"` (confirmed directly against
 * `@radix-ui/react-popover`'s `PopoverTrigger` source); the column header's sort
 * button, wrapped in a `DropdownMenuTrigger asChild` whenever the table is
 * pinnable/movable/hideable (as this one is), instead carries `aria-haspopup="menu"`
 * (confirmed against `@radix-ui/react-dropdown-menu`'s own `DropdownMenuTrigger`).
 *
 * A prefix match, not an exact one: the trigger also renders the active choice as a badge
 * inside itself, so with the default "active" filter the Status trigger's name is
 * "Status Active".
 */
/** jsdom never loads images, so Radix's `AvatarImage` would wait forever. Report every
 * image as already loaded (width 1) or broken (width 0); returns the restore function. */
function stubImageLoading(result: "loaded" | "broken") {
  const complete = jest.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
  const width = jest
    .spyOn(HTMLImageElement.prototype, "naturalWidth", "get")
    .mockReturnValue(result === "loaded" ? 1 : 0);
  return () => {
    complete.mockRestore();
    width.mockRestore();
  };
}

function popoverTrigger(label: string) {
  return (accessibleName: string, element: Element) =>
    (accessibleName === label || accessibleName.startsWith(`${label} `)) &&
    element.getAttribute("aria-haspopup") === "dialog";
}

function staffRecord() {
  return {
    id: "st-1",
    first_name: "Ayesha",
    last_name: "Khan",
    designation_name: "Head Teacher",
    department_name: "Academics",
    campus_name: "Main Campus",
    staff_type: "teaching" as const,
    employment_status: "active",
    updated_at: "2026-09-01T00:00:00Z",
    photo_url: null,
  };
}

/** A second, distinctly-id'd/named fixture — used by the bulk-selection tests, which
 * need 2+ rows to check. */
function secondStaffRecord() {
  return {
    id: "st-2",
    first_name: "Bilal",
    last_name: "Ahmed",
    designation_name: "Lab Assistant",
    department_name: "Science",
    campus_name: "Main Campus",
    staff_type: "non_teaching" as const,
    employment_status: "active",
    updated_at: "2026-09-01T00:00:00Z",
    photo_url: null,
  };
}

/** What the directory requests with nothing in the URL. */
const DEFAULT_REQUEST = {
  page: 1,
  pageSize: 10,
  search: undefined,
  ordering: "last_name",
  employmentStatus: "active",
};

function staffPage(page: number, totalPages: number) {
  return {
    items: [staffRecord()],
    pagination: { page, page_size: 10, total_count: 1, total_pages: totalPages },
  };
}

/** What DRF's page-number pagination answers for a page past the end. */
function pageNotFound() {
  return new ApiError({ code: "not_found", message: "Invalid page.", status: 404, url: "/staff" });
}

/** The address bar's current query, as key/value pairs. */
function urlParams() {
  return Object.fromEntries(new URLSearchParams(window.location.search));
}

describe("StaffDirectoryTable", () => {
  beforeEach(() => {
    setUrl("/staff");
    mockFetchStaffPage.mockReset();
    mockExitStaff.mockReset();
    mockFetchCurrentUser.mockReset().mockResolvedValue(buildUser([]));
  });

  it("renders a page of staff: name, role, status badge, campus, and initials when there is no photo", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);

    expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
    const row = screen.getByText("Ayesha Khan").closest("tr");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText("Head Teacher")).toBeInTheDocument();
    // Scoped to the row: the Status filter trigger also shows "Active" as its badge,
    // since the directory defaults to the active filter.
    expect(within(row as HTMLElement).getByText("Active")).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText("Main Campus")).toBeInTheDocument();

    expect(within(row as HTMLElement).queryByRole("img")).not.toBeInTheDocument();
    expect(within(row as HTMLElement).getByText("AK")).toBeInTheDocument();
  });

  it("humanizes an employment_status not in STATUS_META instead of showing it raw", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [{ ...staffRecord(), employment_status: "on_notice" }],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);

    const row = (await screen.findByText("Ayesha Khan")).closest("tr");
    expect(within(row as HTMLElement).getByText("On notice")).toBeInTheDocument();
    expect(within(row as HTMLElement).queryByText("on_notice")).not.toBeInTheDocument();
  });

  it("shows the staff photo when the record has one", async () => {
    const restoreImages = stubImageLoading("loaded");
    try {
      mockFetchStaffPage.mockResolvedValue({
        items: [{ ...staffRecord(), photo_url: "https://storage.test/ayesha.png" }],
        pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
      });

      renderWithProviders(<StaffDirectoryTable />);

      const row = (await screen.findByText("Ayesha Khan")).closest("tr") as HTMLElement;
      // Decorative (`alt=""` — the name sits beside it), so it has no accessible role.
      await waitFor(() => {
        expect(row.querySelector("img")).toHaveAttribute("src", "https://storage.test/ayesha.png");
      });
      expect(within(row).queryByText("AK")).not.toBeInTheDocument();
    } finally {
      restoreImages();
    }
  });

  it("falls back to initials when the photo fails to load", async () => {
    const restoreImages = stubImageLoading("broken");
    try {
      mockFetchStaffPage.mockResolvedValue({
        items: [{ ...staffRecord(), photo_url: "https://storage.test/expired.png" }],
        pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
      });

      renderWithProviders(<StaffDirectoryTable />);

      const row = (await screen.findByText("Ayesha Khan")).closest("tr") as HTMLElement;
      expect(await within(row).findByText("AK")).toBeInTheDocument();
      expect(row.querySelector("img")).toBeNull();
    } finally {
      restoreImages();
    }
  });

  it("shows the empty state when the directory has no staff", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [],
      pagination: { page: 1, page_size: 10, total_count: 0, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);

    expect(await screen.findByText("No staff found")).toBeInTheDocument();
  });

  it("shows a generic error message when the directory fails to load", async () => {
    mockFetchStaffPage.mockRejectedValue(new Error("network error"));

    renderWithProviders(<StaffDirectoryTable />);

    expect(await screen.findByText(/couldn't load the staff directory/i)).toBeInTheDocument();
  });

  it("shows a permission-denied message on a 403, distinct from the generic error", async () => {
    mockFetchStaffPage.mockRejectedValue(
      new ApiError({ code: "permission_denied", message: "Forbidden", status: 403, url: "/staff" }),
    );

    renderWithProviders(<StaffDirectoryTable />);

    expect(
      await screen.findByText(/you don.t have access to the staff directory/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/couldn't load the staff directory/i)).not.toBeInTheDocument();
  });

  it("re-fetches with a search query after the user types, debounced", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");
    mockFetchStaffPage.mockClear();

    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText("Search staff..."), "khan");

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ search: "khan", page: 1 }),
      );
    });
  });

  it("sorts by the clicked column header, ascending then descending", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");
    mockFetchStaffPage.mockClear();

    const user = userEvent.setup();
    // "Role" (SORT_FIELD.role -> "designation_name") starts unsorted, unlike "Member"
    // which is the table's own default sort — a fresh column exercises the plain
    // unsorted -> ascending -> descending cycle without a pre-existing sort to account for.
    await user.click(screen.getByRole("button", { name: "Role" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ ordering: "designation_name" }),
      );
    });

    // The header button is also the trigger for its column menu (pin/move/hide), which
    // opens modally on the same click and hides the rest of the page until it closes.
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Role" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ ordering: "-designation_name" }),
      );
    });
  });

  it("requests the next page when the pagination control is clicked", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 15, total_pages: 2 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");
    mockFetchStaffPage.mockClear();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Next page" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(expect.objectContaining({ page: 2 }));
    });
  });

  it("Status popover: selecting a status filters by employmentStatus; selecting it again clears it", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");
    mockFetchStaffPage.mockClear();

    const user = userEvent.setup();
    // Plain `{ name: "Status" }` is ambiguous here: the "Status" table column's own
    // sortable header button computes to the identical accessible name "Status" — see
    // `popoverTrigger`'s doc comment above.
    await user.click(screen.getByRole("button", { name: popoverTrigger("Status") }));

    // "Active" starts checked — it's the same state the "Active Users" toggle defaults
    // on, so the popover opens already reflecting that. Clicking it clears the filter.
    await user.click(screen.getByRole("checkbox", { name: "Active" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ employmentStatus: undefined }),
      );
    });

    // `StaffFilterSet.employment_status` is a plain exact-match filter, single value at
    // a time — selecting a different status swaps the filter to that one value.
    await user.click(screen.getByRole("checkbox", { name: "On leave" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ employmentStatus: "on_leave" }),
      );
    });
  });

  it('"Active Users" toggle is the same state as the Status popover\'s "Active" checkbox', async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");

    // Defaults on — the very first fetch already filtered to active staff.
    expect(mockFetchStaffPage).toHaveBeenCalledWith(
      expect.objectContaining({ employmentStatus: "active" }),
    );
    expect(screen.getByRole("switch", { name: "Active Users" })).toBeChecked();

    mockFetchStaffPage.mockClear();
    const user = userEvent.setup();
    await user.click(screen.getByRole("switch", { name: "Active Users" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ employmentStatus: undefined }),
      );
    });
  });

  it("Sort Order popover: Newest joiners sorts -joining_date, Oldest joiners sorts joining_date", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");
    mockFetchStaffPage.mockClear();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Sort Order" }));
    await user.click(screen.getByRole("checkbox", { name: "Newest joiners" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ ordering: "-joining_date" }),
      );
    });

    await user.click(screen.getByRole("checkbox", { name: "Oldest joiners" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ ordering: "joining_date" }),
      );
    });
  });

  it("Sort Order popover: selecting the active preset again resets to the default name sort", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");
    mockFetchStaffPage.mockClear();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Sort Order" }));
    await user.click(screen.getByRole("checkbox", { name: "Newest joiners" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ ordering: "-joining_date" }),
      );
    });

    // Same "select again to clear" behaviour as the Status popover — resets `sorting`
    // back to DEFAULT_SORTING (name, ascending -> "last_name"), not to no sort at all.
    await user.click(screen.getByRole("checkbox", { name: "Newest joiners" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ ordering: "last_name" }),
      );
    });
  });

  it("clicking a column header after a Sort Order preset silently overwrites the preset", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");
    mockFetchStaffPage.mockClear();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Sort Order" }));
    await user.click(screen.getByRole("checkbox", { name: "Newest joiners" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ ordering: "-joining_date" }),
      );
    });

    // The Sort Order popover and column-header sorting share one `sorting` state slot
    // (see the component's own comment on `handleSortOrderToggle`) — clicking a real
    // column header overwrites the `joiningDate` sentinel entirely rather than composing
    // with it.
    await user.click(screen.getByRole("button", { name: "Campus" }));

    await waitFor(() => {
      expect(mockFetchStaffPage).toHaveBeenCalledWith(
        expect.objectContaining({ ordering: "campus_name" }),
      );
    });

    // Close the Campus column menu that same click opened (modal — see the sort test).
    await user.keyboard("{Escape}");

    // The preset is gone, not just superseded in the query: the trigger's badge (and so
    // its accessible name) reverts to the bare "Sort Order" label.
    expect(screen.getByRole("button", { name: "Sort Order" })).toBeInTheDocument();
  });

  it("Edit opens the staff form dialog in edit mode for that row", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit Ayesha Khan" }));

    expect(await screen.findByRole("heading", { name: "Edit staff member" })).toBeInTheDocument();
  });

  it("Exit opens the exit staff dialog for that single row", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Exit Ayesha Khan" }));

    expect(await screen.findByRole("heading", { name: "Exit staff member" })).toBeInTheDocument();
  });

  describe("Delete", () => {
    beforeEach(() => {
      mockFetchStaffPage.mockResolvedValue({
        items: [{ ...staffRecord(), user_id: "user-1" }, secondStaffRecord()],
        pagination: { page: 1, page_size: 10, total_count: 2, total_pages: 1 },
      });
    });

    it("is offered on every row but the viewer's own, in the row and in its sheet", async () => {
      // `buildUser` signs in as "user-1", the account on Ayesha's record.
      mockFetchCurrentUser.mockResolvedValue(buildUser(["staff.staff.delete"]));
      renderWithProviders(<StaffDirectoryTable />);

      expect(await screen.findByRole("button", { name: "Delete Bilal Ahmed" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Delete Ayesha Khan" })).not.toBeInTheDocument();

      await userEvent.setup().click(screen.getByText("Ayesha Khan"));
      const sheet = await screen.findByRole("dialog", { name: /Ayesha Khan/ });
      expect(within(sheet).getByRole("button", { name: "Exit" })).toBeInTheDocument();
      expect(within(sheet).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    });

    it("is hidden without staff.staff.delete", async () => {
      renderWithProviders(
        <>
          <StaffDirectoryTable />
          <UserLoaded />
        </>,
      );
      await screen.findByText("Bilal Ahmed");
      await screen.findByText(USER_LOADED);

      expect(screen.queryByRole("button", { name: /^Delete/ })).not.toBeInTheDocument();
    });

    it("drops only the deleted person from the bulk selection, and nobody on cancel", async () => {
      mockFetchCurrentUser.mockResolvedValue(buildUser(["staff.staff.delete"]));
      mockDeleteStaff.mockResolvedValue(undefined);
      renderWithProviders(<StaffDirectoryTable />);
      const user = userEvent.setup();
      await screen.findByRole("button", { name: "Delete Bilal Ahmed" });
      await user.click(screen.getByRole("checkbox", { name: "Select Ayesha Khan" }));
      await user.click(screen.getByRole("checkbox", { name: "Select Bilal Ahmed" }));

      const answer = async (button: "Cancel" | "Delete") => {
        await user.click(screen.getByRole("button", { name: "Delete Bilal Ahmed" }));
        const dialog = await screen.findByRole("alertdialog", { name: "Delete Bilal Ahmed?" });
        await user.click(within(dialog).getByRole("button", { name: button }));
        await waitFor(() => {
          expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
        });
      };

      await answer("Cancel");
      expect(screen.getByRole("button", { name: "Exit selected (2)" })).toBeInTheDocument();

      await answer("Delete");
      expect(mockDeleteStaff).toHaveBeenCalledWith("st-2");
      expect(screen.getByRole("button", { name: "Exit selected (1)" })).toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: "Select Ayesha Khan" })).toBeChecked();
    });

    it("from the sheet closes the sheet and asks to confirm for that person", async () => {
      mockFetchCurrentUser.mockResolvedValue(buildUser(["staff.staff.delete"]));
      renderWithProviders(<StaffDirectoryTable />);
      await screen.findByRole("button", { name: "Delete Bilal Ahmed" });

      const user = userEvent.setup();
      await user.click(screen.getByText("Bilal Ahmed"));
      const sheet = await screen.findByRole("dialog", { name: /Bilal Ahmed/ });
      await user.click(within(sheet).getByRole("button", { name: "Delete" }));

      expect(
        await screen.findByRole("alertdialog", { name: "Delete Bilal Ahmed?" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("dialog", { name: /staff details/ })).not.toBeInTheDocument();
    });
  });

  it("clicking a row (not its checkbox or actions) opens the staff detail sheet", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");

    const user = userEvent.setup();
    await user.click(screen.getByText("Ayesha Khan"));

    // The sheet's hidden title, distinct from the row text, proves it opened.
    expect(await screen.findByText("Ayesha Khan — staff details")).toBeInTheDocument();
  });

  it("Edit inside the detail sheet closes it and opens the staff form dialog", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");

    const user = userEvent.setup();
    await user.click(screen.getByText("Ayesha Khan"));
    await screen.findByText("Ayesha Khan — staff details");

    await user.click(screen.getByRole("button", { name: "Edit" }));

    expect(await screen.findByRole("heading", { name: "Edit staff member" })).toBeInTheDocument();
    expect(screen.queryByText("Ayesha Khan — staff details")).not.toBeInTheDocument();
  });

  it("Exit inside the detail sheet closes it and opens the exit staff dialog", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");

    const user = userEvent.setup();
    await user.click(screen.getByText("Ayesha Khan"));
    await screen.findByText("Ayesha Khan — staff details");

    await user.click(screen.getByRole("button", { name: "Exit" }));

    expect(await screen.findByRole("heading", { name: "Exit staff member" })).toBeInTheDocument();
    expect(screen.queryByText("Ayesha Khan — staff details")).not.toBeInTheDocument();
  });

  it('the bulk "Exit selected" button is absent with no selection, and appears with the right count once a row is checked', async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord(), secondStaffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 2, total_pages: 1 },
    });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");
    await screen.findByText("Bilal Ahmed");

    expect(screen.queryByRole("button", { name: /Exit selected/i })).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("checkbox", { name: "Select Ayesha Khan" }));

    expect(await screen.findByRole("button", { name: "Exit selected (1)" })).toBeInTheDocument();
  });

  it("clicking the bulk button opens ExitStaffDialog with every selected id/name, correctly paired even when rows are checked out of order", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord(), secondStaffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 2, total_pages: 1 },
    });
    // "st-2" (Bilal Ahmed) fails, "st-1" (Ayesha Khan) succeeds — if the failure list's
    // id/name pairing were ever wrong, this would surface as the WRONG name shown next to
    // the failure message.
    mockExitStaff.mockImplementation((id: string) =>
      id === "st-1"
        ? Promise.resolve({ ...staffRecord(), employment_status: "resigned" })
        : Promise.reject(
            new ApiError({
              code: "domain_rule_violation",
              message: "This staff member has already exited",
              status: 409,
              url: "/staff/st-2:exit",
            }),
          ),
    );

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");
    await screen.findByText("Bilal Ahmed");

    const user = userEvent.setup();
    // Non-sequential order: the second row is checked before the first.
    await user.click(screen.getByRole("checkbox", { name: "Select Bilal Ahmed" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Ayesha Khan" }));

    await user.click(screen.getByRole("button", { name: "Exit selected (2)" }));

    expect(
      await screen.findByRole("heading", { name: "Exit 2 staff members" }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^exit date\s*\*?$/i), {
      target: { value: "2026-09-10" },
    });
    await user.type(screen.getByLabelText(/^exit reason\s*\*?$/i), "Bulk exit test");
    await user.click(screen.getByRole("button", { name: /^exit staff members$/i }));

    await waitFor(() => {
      expect(mockExitStaff).toHaveBeenCalledTimes(2);
    });
    // The right name shows up next to the failing id — proves selectedIds/selectedNames
    // stayed paired by row, not by click sequence.
    expect(
      await screen.findByText(/Bilal Ahmed — This staff member has already exited/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Ayesha Khan — /)).not.toBeInTheDocument();
  });

  it("clears the row selection once the exit dialog closes on genuine success", async () => {
    mockFetchStaffPage.mockResolvedValue({
      items: [staffRecord(), secondStaffRecord()],
      pagination: { page: 1, page_size: 10, total_count: 2, total_pages: 1 },
    });
    mockExitStaff.mockResolvedValue({ ...staffRecord(), employment_status: "resigned" });

    renderWithProviders(<StaffDirectoryTable />);
    await screen.findByText("Ayesha Khan");
    await screen.findByText("Bilal Ahmed");

    const user = userEvent.setup();
    await user.click(screen.getByRole("checkbox", { name: "Select Ayesha Khan" }));
    await user.click(await screen.findByRole("button", { name: "Exit selected (1)" }));

    expect(await screen.findByRole("heading", { name: "Exit staff member" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^exit date\s*\*?$/i), {
      target: { value: "2026-09-10" },
    });
    await user.type(screen.getByLabelText(/^exit reason\s*\*?$/i), "Resigned voluntarily");
    await user.click(screen.getByRole("button", { name: /^exit staff member$/i }));

    // The dialog closing on genuine success is what triggers the selection clear (see
    // staff-directory-table.tsx's `previousExitDialogRef` effect) — asserting the bulk
    // button is gone again is the more direct signal than re-querying the row's own
    // checkbox, since the button's presence is itself derived straight from
    // `selectedIds.length`.
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /Exit selected/i })).not.toBeInTheDocument();
    });
  });

  describe("view state in the URL", () => {
    it("opens a shared link with its search, status, sort and page", async () => {
      setUrl("/staff?search=khan&status=on_leave&sort=-joiningDate&page=2");
      mockFetchStaffPage.mockResolvedValue(staffPage(2, 3));

      renderWithProviders(<StaffDirectoryTable />);

      await waitFor(() => {
        expect(mockFetchStaffPage).toHaveBeenCalledWith({
          page: 2,
          pageSize: 10,
          search: "khan",
          ordering: "-joining_date",
          employmentStatus: "on_leave",
        });
      });
      expect(screen.getByPlaceholderText("Search staff...")).toHaveValue("khan");
      expect(screen.getByRole("button", { name: "Sort Order Newest joiners" })).toBeInTheDocument();
      expect(await screen.findByRole("button", { name: "Go to page 2" })).toHaveAttribute(
        "aria-current",
        "page",
      );
    });

    it("writes the Sort Order preset as sort=joiningDate", async () => {
      mockFetchStaffPage.mockResolvedValue(staffPage(1, 1));
      const user = userEvent.setup();

      renderWithProviders(<StaffDirectoryTable />);
      await screen.findByText("Ayesha Khan");

      await user.click(screen.getByRole("button", { name: "Sort Order" }));
      await user.click(screen.getByRole("checkbox", { name: "Oldest joiners" }));

      expect(urlParams()).toEqual({ sort: "joiningDate" });
    });

    it("writes status=all with Active Users off, sends no status, and keeps it on reload", async () => {
      setUrl("/staff?page=2");
      mockFetchStaffPage.mockResolvedValue(staffPage(2, 3));
      const user = userEvent.setup();

      const { unmount } = renderWithProviders(<StaffDirectoryTable />);
      await screen.findByText("Ayesha Khan");

      await user.click(screen.getByRole("switch", { name: "Active Users" }));

      expect(urlParams()).toEqual({ status: "all" });
      await waitFor(() => {
        expect(mockFetchStaffPage).toHaveBeenLastCalledWith({
          ...DEFAULT_REQUEST,
          employmentStatus: undefined,
        });
      });

      unmount();
      mockFetchStaffPage.mockClear();
      renderWithProviders(<StaffDirectoryTable />);

      expect(await screen.findByRole("switch", { name: "Active Users" })).not.toBeChecked();
      await waitFor(() => {
        expect(mockFetchStaffPage).toHaveBeenCalledWith({
          ...DEFAULT_REQUEST,
          employmentStatus: undefined,
        });
      });
    });

    it("writes sort=none for a header cycled to unsorted, sends no ordering, and keeps it on reload", async () => {
      mockFetchStaffPage.mockResolvedValue(staffPage(1, 1));
      const user = userEvent.setup();

      const { unmount } = renderWithProviders(<StaffDirectoryTable />);
      await screen.findByText("Ayesha Khan");

      // "Member" is the default sort (ascending): one click makes it descending, the next
      // clears it. Escape closes the column menu each click also opens.
      await user.click(screen.getByRole("button", { name: "Member" }));
      expect(urlParams()).toEqual({ sort: "-name" });
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("button", { name: "Member" }));
      await user.keyboard("{Escape}");

      expect(urlParams()).toEqual({ sort: "none" });
      await waitFor(() => {
        expect(mockFetchStaffPage).toHaveBeenLastCalledWith({
          ...DEFAULT_REQUEST,
          ordering: undefined,
        });
      });

      unmount();
      mockFetchStaffPage.mockClear();
      renderWithProviders(<StaffDirectoryTable />);

      await waitFor(() => {
        expect(mockFetchStaffPage).toHaveBeenCalledWith({
          ...DEFAULT_REQUEST,
          ordering: undefined,
        });
      });
    });

    it("writes a hidden column to the URL", async () => {
      mockFetchStaffPage.mockResolvedValue(staffPage(1, 1));
      const user = userEvent.setup();

      renderWithProviders(<StaffDirectoryTable />);
      await screen.findByText("Ayesha Khan");

      await user.click(screen.getByRole("button", { name: "Columns" }));
      // No `headerTitle` on these columns, so the menu names each by its id.
      await user.click(await screen.findByRole("menuitemcheckbox", { name: "role" }));

      expect(urlParams()).toEqual({ hidden: "role" });
    });

    it("sends the default request for hand-edited garbage", async () => {
      setUrl("/staff?page=abc&page_size=999&sort=nope&hidden=foo&status=bogus");
      mockFetchStaffPage.mockResolvedValue(staffPage(1, 1));

      renderWithProviders(<StaffDirectoryTable />);

      await screen.findByText("Ayesha Khan");
      expect(mockFetchStaffPage.mock.calls).toEqual([[DEFAULT_REQUEST]]);
      expect(screen.getByRole("switch", { name: "Active Users" })).toBeChecked();
    });

    it("lands on page 1 when a linked page no longer exists", async () => {
      setUrl("/staff?page=9");
      mockFetchStaffPage.mockImplementation((query = {}) =>
        query.page === 9 ? Promise.reject(pageNotFound()) : Promise.resolve(staffPage(1, 1)),
      );

      renderWithProviders(<StaffDirectoryTable />);

      expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
      expect(mockFetchStaffPage).toHaveBeenCalledWith({ ...DEFAULT_REQUEST, page: 9 });
      expect(mockFetchStaffPage).toHaveBeenLastCalledWith(DEFAULT_REQUEST);
      expect(urlParams()).toEqual({});
      expect(screen.queryByText(/couldn't load the staff directory/i)).not.toBeInTheDocument();
    });

    it("never shows the empty state while a stale page resets to page 1", async () => {
      setUrl("/staff?page=9");
      // Page 1 stays pending, so any empty state seen came from the reset itself.
      mockFetchStaffPage.mockImplementation((query = {}) =>
        query.page === 9
          ? Promise.reject(pageNotFound())
          : new Promise<ReturnType<typeof staffPage>>(() => undefined),
      );
      const watcher = watchForAddedText(/no staff found/i);

      renderWithProviders(<StaffDirectoryTable />);

      await waitFor(() => {
        expect(mockFetchStaffPage).toHaveBeenLastCalledWith(DEFAULT_REQUEST);
      });
      expect(urlParams()).toEqual({});
      expect(watcher.stop()).toBe(false);
    });

    it("clamps to the last page when the response shows the linked page is past the end", async () => {
      setUrl("/staff?page=3");
      mockFetchStaffPage.mockImplementation((query = {}) =>
        Promise.resolve(staffPage(query.page ?? 1, 2)),
      );

      renderWithProviders(<StaffDirectoryTable />);

      await waitFor(() => {
        expect(urlParams()).toEqual({ page: "2" });
      });
      await waitFor(() => {
        expect(mockFetchStaffPage).toHaveBeenLastCalledWith({ ...DEFAULT_REQUEST, page: 2 });
      });
    });

    it("keeps a linked page while its first response is still loading", async () => {
      setUrl("/staff?page=2");
      let resolvePage: (page: ReturnType<typeof staffPage>) => void = () => undefined;
      const firstResponse = new Promise<ReturnType<typeof staffPage>>((resolve) => {
        resolvePage = resolve;
      });
      mockFetchStaffPage.mockReturnValue(firstResponse);

      renderWithProviders(<StaffDirectoryTable />);

      await waitFor(() => {
        expect(mockFetchStaffPage).toHaveBeenCalledWith({ ...DEFAULT_REQUEST, page: 2 });
      });
      expect(urlParams()).toEqual({ page: "2" });

      act(() => {
        resolvePage(staffPage(2, 2));
      });

      expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
      expect(urlParams()).toEqual({ page: "2" });
      expect(mockFetchStaffPage).not.toHaveBeenCalledWith(expect.objectContaining({ page: 1 }));
    });
  });
});
