import type { AuthenticatedUser } from "@schoolhub/types";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { toCsvBlob } from "@/lib/csv";
import { saveBlob } from "@/lib/helpers";
import { ApiError, Services } from "@/services";
import type { BackgroundJobRecord, ImportJobResult } from "@/services/modules/jobs/jobs-service";
import {
  CLOSED_SESSION,
  CURRENT_SESSION,
  PLANNED_SESSION,
  PLANNED_SESSION_ID,
  SESSION_ID,
  SESSIONS,
} from "@/test-fixtures/academics";
import { refetchAll, renderWithClient } from "@/test-utils";

import { StudentImportDialog } from "../student-import-dialog";

jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    jobs: { fetchJob: jest.fn() },
    schoolOrganization: { fetchAcademicSessions: jest.fn() },
    students: { triggerStudentImport: jest.fn(), downloadStudentImportTemplate: jest.fn() },
  },
}));
jest.mock("@/lib/helpers", () => ({
  ...jest.requireActual<object>("@/lib/helpers"),
  saveBlob: jest.fn(),
}));
jest.mock("@/lib/csv", () => ({ toCsvBlob: jest.fn(() => new Blob()) }));
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

const start = jest.mocked(Services.students.triggerStudentImport);
const fetchJob = jest.mocked(Services.jobs.fetchJob);
const fetchSessions = jest.mocked(Services.schoolOrganization.fetchAcademicSessions);

const STORED_JOB = "schoolhub:students-import-job:user-1";
const USER = {
  id: "user-1",
  permissions: ["students.student.import"],
} as unknown as AuthenticatedUser;

function report(overrides: Partial<ImportJobResult> = {}): ImportJobResult {
  return {
    check_only: true,
    total: 3,
    succeeded: 3,
    failed: 0,
    skipped: 0,
    errors: [],
    errors_total: 0,
    notes: [],
    notes_total: 0,
    skipped_rows: [],
    guardians_created: 2,
    guardians_linked: 1,
    ...overrides,
  };
}

function job(overrides: Partial<BackgroundJobRecord> = {}): BackgroundJobRecord {
  const now = new Date().toISOString();
  return {
    id: "check-1",
    job_type: "import.students",
    status: "running",
    progress: 40,
    result: null,
    error: null,
    created_at: now,
    started_at: now,
    ...overrides,
  };
}

function finished(result: ImportJobResult): BackgroundJobRecord {
  return job({ status: "succeeded", progress: 100, result: { ...result } });
}

function render() {
  renderWithClient(<StudentImportDialog open onOpenChange={jest.fn()} />);
  return userEvent.setup();
}

function unavailable(status: number) {
  return new ApiError({ code: "error", message: "No.", status, url: "/jobs/save-1" });
}

const FILE = new File(["first_name"], "students.csv", { type: "text/csv" });

async function checkFile(user: ReturnType<typeof userEvent.setup>) {
  await user.upload(screen.getByLabelText("File"), FILE);
  const button = screen.getByRole("button", { name: "Check file" });
  await waitFor(() => {
    expect(button).toBeEnabled();
  });
  await user.click(button);
}

describe("StudentImportDialog", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.sessionStorage.clear();
    jest.mocked(Services.auth.fetchCurrentUser).mockResolvedValue(USER);
    fetchSessions.mockResolvedValue(SESSIONS);
    start.mockImplementation((_file, { mode }) => Promise.resolve({ jobId: `${mode}-1` }));
  });

  it("checks the file, then imports the same file with the same answers", async () => {
    fetchJob.mockImplementation((id) =>
      Promise.resolve(finished(report({ check_only: id === "check-1" }))),
    );
    const user = render();
    await user.click(screen.getByRole("combobox", { name: "Date format" }));
    await user.click(screen.getByRole("option", { name: /^DD\/MM\/YYYY/ }));
    await checkFile(user);

    expect(await screen.findByText("3 ready to import")).toBeInTheDocument();
    expect(screen.getByText("Guardians: 2 to add, 1 already known.")).toBeInTheDocument();
    // The answers the file was checked with can't change under it.
    expect(screen.getByRole("combobox", { name: "Date format" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Import 3 students" }));

    expect(await screen.findByText("3 imported")).toBeInTheDocument();
    const answers = { dateFormat: "dmy", academicSessionId: SESSION_ID };
    expect(start.mock.calls.map(([, options]) => options)).toEqual([
      { mode: "check", ...answers },
      { mode: "save", ...answers },
    ]);
    const [checked, saved] = start.mock.calls.map(([file]) => file);
    expect(checked?.name).toBe(FILE.name);
    expect(saved).toBe(checked);
    // A copy: the file on disk may be edited between the two.
    expect(checked).not.toBe(FILE);
    expect(screen.queryByRole("button", { name: /^Import \d/ })).not.toBeInTheDocument();
  });

  it.each([
    {
      permissions: [
        "students.student.import",
        "students.portal-account.invite",
        "students.guardian.view",
      ],
      links: 1,
    },
    { permissions: ["students.student.import"], links: 0 },
  ])("leads to the invitations after an import: $links link", async ({ permissions, links }) => {
    jest
      .mocked(Services.auth.fetchCurrentUser)
      .mockResolvedValue({ ...USER, permissions } as unknown as AuthenticatedUser);
    fetchJob.mockImplementation((id) =>
      Promise.resolve(finished(report({ check_only: id === "check-1" }))),
    );
    const user = render();
    await checkFile(user);
    const button = await screen.findByRole("button", { name: "Import 3 students" });
    expect(screen.queryByRole("link", { name: "Review and invite parents" })).toBeNull();
    await user.click(button);
    await screen.findByText("3 imported");

    expect(screen.queryAllByRole("link", { name: "Review and invite parents" })).toHaveLength(
      links,
    );
  });

  it("can't start the same import twice", async () => {
    start.mockResolvedValueOnce({ jobId: "check-1" });
    start.mockReturnValueOnce(new Promise(() => undefined));
    fetchJob.mockResolvedValue(finished(report()));
    const user = render();
    await checkFile(user);
    const button = await screen.findByRole("button", { name: "Import 3 students" });
    expect(button).toBeEnabled();
    await user.click(button);

    await waitFor(() => {
      expect(button).toBeDisabled();
    });
    await user.click(button);
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("imports into the year the file was checked for, though the current year has moved", async () => {
    fetchJob.mockResolvedValue(finished(report()));
    const { queryClient } = renderWithClient(<StudentImportDialog open onOpenChange={jest.fn()} />);
    const user = userEvent.setup();
    await checkFile(user);
    await screen.findByText("3 ready to import");
    fetchSessions.mockResolvedValue([
      { ...CURRENT_SESSION, is_current: false },
      { ...PLANNED_SESSION, is_current: true },
    ]);
    await refetchAll(queryClient);

    expect(screen.getByRole("combobox", { name: "Academic session" })).toHaveTextContent(
      CURRENT_SESSION.name,
    );
    await user.click(screen.getByRole("button", { name: "Import 3 students" }));

    expect(start).toHaveBeenLastCalledWith(
      expect.any(File),
      expect.objectContaining({ mode: "save", academicSessionId: SESSION_ID }),
    );
  });

  it("never offers to import a file under another file's check", async () => {
    let accept: (value: { jobId: string }) => void = () => undefined;
    start.mockReturnValueOnce(
      new Promise((resolve) => {
        accept = resolve;
      }),
    );
    fetchJob.mockResolvedValue(finished(report()));
    const first = renderWithClient(<StudentImportDialog open onOpenChange={jest.fn()} />);
    await checkFile(userEvent.setup());
    await waitFor(() => {
      expect(start).toHaveBeenCalledTimes(1);
    });
    first.unmount();

    const user = render();
    await user.upload(screen.getByLabelText("File"), new File(["x"], "other.csv"));
    act(() => {
      accept({ jobId: "check-1" });
    });

    expect(await screen.findByText("3 ready to import")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Import \d/ })).not.toBeInTheDocument();
  });

  it("starts again after a failed import with an empty file field", async () => {
    fetchJob.mockImplementation((id) =>
      Promise.resolve(id === "check-1" ? finished(report()) : job({ status: "failed" })),
    );
    const user = render();
    await checkFile(user);
    await user.click(await screen.findByRole("button", { name: "Import 3 students" }));
    await user.click(await screen.findByRole("button", { name: "Start again" }));

    expect(screen.getByLabelText<HTMLInputElement>("File").files).toHaveLength(0);
    await checkFile(user);
    expect(start).toHaveBeenCalledTimes(3);
  });

  it("keeps the checked file while the check runs in the background", async () => {
    fetchJob.mockResolvedValue(job());
    const view = renderWithClient(<StudentImportDialog open onOpenChange={jest.fn()} />);
    const user = userEvent.setup();
    await checkFile(user);
    await user.click(await screen.findByRole("button", { name: "Run in background" }));
    view.rerender(<StudentImportDialog open={false} onOpenChange={jest.fn()} />);
    fetchJob.mockResolvedValue(finished(report()));
    view.rerender(<StudentImportDialog open onOpenChange={jest.fn()} />);

    expect(await screen.findByRole("button", { name: "Import 3 students" })).toBeEnabled();
  });

  it("says nobody is new when every student is already there", async () => {
    fetchJob.mockResolvedValue(finished(report({ succeeded: 0, skipped: 3 })));
    await checkFile(render());

    expect(await screen.findByText(/^Every student in this file is already/)).toBeInTheDocument();
    expect(screen.queryByText(/^No row is ready/)).not.toBeInTheDocument();
  });

  it("offers no import when no row is ready", async () => {
    fetchJob.mockResolvedValue(
      finished(
        report({
          succeeded: 0,
          failed: 1,
          errors: [{ row: "2", field: "class", issue: "No active class has this name or code." }],
        }),
      ),
    );
    await checkFile(render());

    expect(await screen.findByText("1 with problems")).toBeInTheDocument();
    expect(screen.getByText(/^No row is ready to import\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Import \d/ })).not.toBeInTheDocument();
  });

  it("asks for a new check when another file is chosen", async () => {
    fetchJob.mockResolvedValue(finished(report()));
    const user = render();
    await checkFile(user);
    await screen.findByText("3 ready to import");

    await user.upload(screen.getByLabelText("File"), new File(["x"], "corrected.csv"));

    expect(screen.queryByText("3 ready to import")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check file" })).toBeEnabled();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("lists the problems, the notes and the students already there", async () => {
    fetchJob.mockResolvedValue(
      finished(
        report({
          failed: 1,
          skipped: 1,
          errors: [{ row: "2", field: "section", issue: "This section is full." }],
          notes: [{ row: "3", field: "guardian_phone", issue: "Same name and phone." }],
          skipped_rows: [{ row: "4", field: "first_name", issue: "Already at the school." }],
        }),
      ),
    );
    await checkFile(render());

    const tables = await screen.findAllByRole("table");
    expect(
      tables.map((table) =>
        within(table)
          .getAllByRole("cell")
          .map((c) => c.textContent),
      ),
    ).toEqual([
      ["2", "section", "This section is full."],
      ["3", "guardian_phone", "Same name and phone."],
      ["4", "first_name", "Already at the school."],
    ]);
    expect(screen.getByText("Problems to fix")).toBeInTheDocument();
    expect(screen.getByText("Worth checking")).toBeInTheDocument();
    expect(screen.getByText("Rows skipped")).toBeInTheDocument();
  });

  it("shows the first 100 rows of a long list, and downloads the whole of it", async () => {
    const errors = Array.from({ length: 101 }, (_, index) => ({
      row: String(index + 2),
      field: "gender",
      issue: "Not a gender.",
    }));
    fetchJob.mockResolvedValue(finished(report({ failed: 700, errors, errors_total: 700 })));
    const user = render();
    await checkFile(user);

    const table = await screen.findByRole("table");
    // The heading row too.
    expect(within(table).getAllByRole("row")).toHaveLength(101);
    expect(screen.getByText("1 more row is in the downloaded list.")).toBeInTheDocument();
    expect(screen.getByText(/only the first rows of each list are kept/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Download list" }));

    const rows = jest.mocked(toCsvBlob).mock.calls[0]?.[0] ?? [];
    expect(rows).toHaveLength(102);
    expect(rows.slice(0, 2)).toEqual([
      ["Row", "List", "Field", "Issue"],
      ["2", "Problems to fix", "gender", "Not a gender."],
    ]);
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "import-report.csv");
  });

  it("after a reload shows the check's report and asks for the file again", async () => {
    window.sessionStorage.setItem(STORED_JOB, "check-1");
    fetchJob.mockResolvedValue(finished(report()));
    const user = render();

    expect(await screen.findByText("3 ready to import")).toBeInTheDocument();
    expect(screen.getByText("Choose the file again to check and import it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Import \d/ })).not.toBeInTheDocument();
    await user.upload(screen.getByLabelText("File"), FILE);

    expect(screen.getByRole("button", { name: "Check file" })).toBeInTheDocument();
  });

  it.each([
    ["running since long ago", { started_at: "2026-01-01T00:00:00Z" }],
    ["queued since long ago", { status: "queued" as const, started_at: null }],
  ])("offers Start again for a job %s", async (_name, times) => {
    window.sessionStorage.setItem(STORED_JOB, "save-1");
    fetchJob.mockResolvedValue(job({ created_at: "2026-01-01T00:00:00Z", ...times }));
    const user = render();

    await user.click(await screen.findByRole("button", { name: "Start again" }));

    expect(screen.getByRole("button", { name: "Check file" })).toBeInTheDocument();
    expect(window.sessionStorage.getItem(STORED_JOB)).toBeNull();
  });

  it("offers Start again when the job can't be read any more", async () => {
    window.sessionStorage.setItem(STORED_JOB, "save-1");
    fetchJob.mockRejectedValue(unavailable(403));
    render();

    expect(await screen.findByRole("button", { name: "Start again" })).toBeInTheDocument();
    expect(screen.getByText(/^This import can no longer be followed\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run in background" })).not.toBeInTheDocument();
  });

  it("does not call a job stopped because one poll failed", async () => {
    window.sessionStorage.setItem(STORED_JOB, "save-1");
    fetchJob.mockRejectedValue(unavailable(503));
    render();

    expect(await screen.findByText(/^The progress could not be read\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start again" })).not.toBeInTheDocument();
  });

  it("follows a long import past the usual two minutes", async () => {
    window.sessionStorage.setItem(STORED_JOB, "save-1");
    fetchJob.mockResolvedValue(job());
    jest.useFakeTimers({ advanceTimers: true });
    try {
      render();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(180_000);
      });

      expect(screen.getByText("Working through the file — 40%")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Start again" })).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it("keeps following a job that is still at work", async () => {
    fetchJob.mockResolvedValue(job());
    await checkFile(render());

    expect(await screen.findByText("Working through the file — 40%")).toBeInTheDocument();
    expect(screen.getByLabelText("File")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Start again" })).not.toBeInTheDocument();
  });

  it("says a failed job stopped, never its raw error", async () => {
    fetchJob.mockResolvedValue(job({ status: "failed", error: "Traceback: Zara Khan" }));
    await checkFile(render());

    expect(await screen.findByText(/^This stopped before it finished\./)).toBeInTheDocument();
    expect(screen.queryByText(/Traceback/)).not.toBeInTheDocument();
    const toasts = jest.mocked(toast.error).mock.calls.map(([message]) => message);
    expect(toasts).toEqual([expect.stringMatching(/^This stopped before it finished\./)]);
  });

  it("offers only the open years, starting from the current one", async () => {
    const user = render();
    const picker = screen.getByRole("combobox", { name: "Academic session" });
    await waitFor(() => {
      expect(picker).toHaveTextContent(CURRENT_SESSION.name);
    });

    await user.click(picker);
    expect(screen.queryByRole("option", { name: new RegExp(CLOSED_SESSION.name) })).toBeNull();
    await user.click(screen.getByRole("option", { name: new RegExp(PLANNED_SESSION.name) }));
    fetchJob.mockResolvedValue(job());
    await checkFile(user);

    expect(start).toHaveBeenCalledWith(
      expect.any(File),
      expect.objectContaining({ academicSessionId: PLANNED_SESSION_ID }),
    );
  });

  it("uses a new school's only open year, though it isn't current yet", async () => {
    fetchSessions.mockResolvedValue([PLANNED_SESSION, CLOSED_SESSION]);
    fetchJob.mockResolvedValue(job());
    await checkFile(render());

    expect(start).toHaveBeenCalledWith(
      expect.any(File),
      expect.objectContaining({ academicSessionId: PLANNED_SESSION_ID }),
    );
  });

  it("can't check a file when no year is open, and says why", async () => {
    fetchSessions.mockResolvedValue([CLOSED_SESSION]);
    const user = render();

    expect(await screen.findByText(/^Open an academic year first\./)).toBeInTheDocument();
    await user.upload(screen.getByLabelText("File"), FILE);
    expect(screen.getByRole("button", { name: "Check file" })).toBeDisabled();
  });

  it("says the years could not be loaded, and tries again", async () => {
    fetchSessions.mockRejectedValueOnce(unavailable(500));
    const user = render();

    expect(await screen.findByText("The academic years could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("combobox", { name: "Academic session" })).toHaveTextContent(
      CURRENT_SESSION.name,
    );
  });

  it("says so when the template can't be downloaded", async () => {
    jest
      .mocked(Services.students.downloadStudentImportTemplate)
      .mockRejectedValue(unavailable(500));

    await render().click(screen.getByRole("button", { name: "Download template" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("The template could not be downloaded.");
    });
  });

  it("downloads the template", async () => {
    const file = new Blob(["xlsx"]);
    jest.mocked(Services.students.downloadStudentImportTemplate).mockResolvedValue(file);

    await render().click(screen.getByRole("button", { name: "Download template" }));

    await waitFor(() => {
      expect(saveBlob).toHaveBeenCalledWith(file, "student-import-template.xlsx");
    });
  });
});
