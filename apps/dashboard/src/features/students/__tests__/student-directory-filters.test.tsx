import { useState } from "react";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import { renderWithProviders } from "@/test-utils";
import { StudentDirectoryFilters } from "../student-directory-filters";

jest.mock("@/services", () => ({
  Services: {
    dashboard: { fetchCampuses: jest.fn().mockResolvedValue([]) },
    schoolOrganization: {
      fetchHouses: jest.fn().mockResolvedValue([]),
      fetchClasses: jest.fn(),
      fetchSections: jest.fn(),
      fetchAcademicSessions: jest.fn(),
    },
  },
}));

const mockFetchClasses = Services.schoolOrganization.fetchClasses as jest.MockedFunction<
  typeof Services.schoolOrganization.fetchClasses
>;
const mockFetchSections = Services.schoolOrganization.fetchSections as jest.MockedFunction<
  typeof Services.schoolOrganization.fetchSections
>;
const mockFetchAcademicSessions = Services.schoolOrganization
  .fetchAcademicSessions as jest.MockedFunction<
  typeof Services.schoolOrganization.fetchAcademicSessions
>;

function baseProps() {
  return {
    searchInput: "",
    onSearchInputChange: jest.fn(),
    statusFilter: "all",
    onStatusFilterChange: jest.fn(),
    campusId: "",
    onCampusIdChange: jest.fn(),
    houseId: "",
    onHouseIdChange: jest.fn(),
    academicSessionId: "",
    onAcademicSessionIdChange: jest.fn(),
    classId: "",
    onClassIdChange: jest.fn(),
    sectionId: "",
    onSectionIdChange: jest.fn(),
  };
}

/** `StudentDirectoryFilters` is fully controlled by its parent — `classId`/`sectionId` are
 * props, not internal state. A test that needs the cascading section fetch to actually fire
 * after picking a class needs a stateful wrapper to feed the changed id back in, the same
 * way the real `student-directory-table.tsx` parent does. */
function StatefulHarness() {
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  return (
    <StudentDirectoryFilters
      {...baseProps()}
      classId={classId}
      onClassIdChange={setClassId}
      sectionId={sectionId}
      onSectionIdChange={setSectionId}
    />
  );
}

describe("StudentDirectoryFilters — status", () => {
  it("filters by graduated students", async () => {
    mockFetchClasses.mockResolvedValue([]);
    mockFetchAcademicSessions.mockResolvedValue([]);
    const props = baseProps();
    renderWithProviders(<StudentDirectoryFilters {...props} />);

    await userEvent.click(screen.getByRole("button", { name: /status/i }));
    await userEvent.click(await screen.findByRole("checkbox", { name: "Graduated" }));

    expect(props.onStatusFilterChange).toHaveBeenCalledWith("graduated");
  });
});

describe("StudentDirectoryFilters — academic session/class/section", () => {
  beforeEach(() => {
    mockFetchClasses.mockReset();
    mockFetchSections.mockReset();
    mockFetchAcademicSessions.mockReset();
    mockFetchClasses.mockResolvedValue([
      { id: "class-1", name: "Grade 1" },
      { id: "class-2", name: "Grade 2 (inactive)" },
    ]);
    mockFetchSections.mockResolvedValue([{ id: "section-1", name: "A", campus_id: "campus-1" }]);
    mockFetchAcademicSessions.mockResolvedValue([
      { id: "sess-1", name: "2026-27", status: "active", is_current: true, end_date: "2027-03-31" },
      {
        id: "sess-closed",
        name: "2024-25",
        status: "closed",
        is_current: false,
        end_date: "2025-03-31",
      },
    ]);
  });

  it("fetches classes/sessions with no isActive param — shows every option regardless of status", async () => {
    renderWithProviders(<StudentDirectoryFilters {...baseProps()} />);

    expect(mockFetchClasses).toHaveBeenCalledWith();

    await userEvent.click(screen.getByRole("combobox", { name: /academic session/i }));
    // Unlike the enroll picker, a closed session still appears here — the directory
    // filter's whole purpose is historical lookup.
    expect(await screen.findByRole("option", { name: "2024-25" })).toBeInTheDocument();
  });

  it("cascades section options to the chosen class, with no isActive/campus_id param", async () => {
    renderWithProviders(<StatefulHarness />);

    await userEvent.click(screen.getByRole("combobox", { name: /^class$/i }));
    await userEvent.click(await screen.findByRole("option", { name: "Grade 1" }));

    expect(mockFetchSections).toHaveBeenCalledWith({ classId: "class-1" });
  });

  it("reports only the class change; the caller clears the section in the same write", async () => {
    const onClassIdChange = jest.fn();
    const onSectionIdChange = jest.fn();
    renderWithProviders(
      <StudentDirectoryFilters
        {...baseProps()}
        onClassIdChange={onClassIdChange}
        onSectionIdChange={onSectionIdChange}
      />,
    );

    await userEvent.click(screen.getByRole("combobox", { name: /^class$/i }));
    await userEvent.click(await screen.findByRole("option", { name: "Grade 1" }));

    expect(onClassIdChange).toHaveBeenCalledTimes(1);
    expect(onSectionIdChange).not.toHaveBeenCalled();
  });

  it("disables the section picker until a class is chosen", () => {
    renderWithProviders(<StudentDirectoryFilters {...baseProps()} />);

    expect(screen.getByRole("combobox", { name: /^section$/i })).toBeDisabled();
  });

  it("clears the academic session filter when All is re-selected", async () => {
    const onAcademicSessionIdChange = jest.fn();
    renderWithProviders(
      <StudentDirectoryFilters
        {...baseProps()}
        academicSessionId="sess-1"
        onAcademicSessionIdChange={onAcademicSessionIdChange}
      />,
    );

    await userEvent.click(screen.getByRole("combobox", { name: /academic session/i }));
    await userEvent.click(await screen.findByRole("option", { name: "All" }));

    expect(onAcademicSessionIdChange).toHaveBeenCalledWith("");
  });

  it("clears the section filter when All is re-selected", async () => {
    const onSectionIdChange = jest.fn();
    renderWithProviders(
      <StudentDirectoryFilters
        {...baseProps()}
        classId="class-1"
        sectionId="section-1"
        onSectionIdChange={onSectionIdChange}
      />,
    );

    await userEvent.click(screen.getByRole("combobox", { name: /^section$/i }));
    await userEvent.click(await screen.findByRole("option", { name: "All" }));

    expect(onSectionIdChange).toHaveBeenCalledWith("");
  });
});
