import { ApiError } from "@schoolhub/api-client";
import { QueryClient } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import type { StudentRecord } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithProviders, setMatchesMobile } from "@/test-utils";

import { WithdrawStudentDialog } from "../withdraw-student-dialog";

jest.mock("@/services", () => {
  const fixtures = jest.requireActual<{
    servicesMock: (domains: Record<string, readonly string[]>) => unknown;
  }>("@/test-fixtures/services-mock");
  return fixtures.servicesMock({
    auth: ["fetchCurrentUser"],
    students: ["withdrawStudent"],
  });
});

const mockWithdrawStudent = Services.students.withdrawStudent as jest.MockedFunction<
  typeof Services.students.withdrawStudent
>;

// Same shape as student-detail-sheet.test.tsx's own `studentDetail` fixture — every
// nullable field defaults to a real, non-null value so an override only ever changes
// the field a given test actually cares about.
function studentRecord(overrides: Partial<StudentRecord> = {}): StudentRecord {
  return {
    id: "stu-1",
    admission_number: "2026-0050",
    user_id: null,
    portal_status: "none",
    first_name: "Aisha",
    last_name: "Khan",
    preferred_name: "Ash",
    date_of_birth: "2015-03-12",
    gender: "female",
    photo_file_id: null,
    photo_url: null,
    campus_id: "campus-1",
    campus_name: "Main Campus",
    house_id: "house-1",
    house_name: "Blue House",
    status: "withdrawn",
    admission_date: "2026-01-10",
    blood_group: "O+",
    nationality: "Pakistani",
    religion: "Islam",
    previous_school: "City Grammar School",
    medical_notes: "No known allergies.",
    address: null,
    custom_fields: null,
    created_at: "2026-01-10T00:00:00Z",
    updated_at: "2026-09-20T00:00:00Z",
    ...overrides,
  };
}

/** Fills both required fields — the reason `Textarea` and the effective-date
 * `<input type="date">` — same reasoning as exit-staff-dialog.test.tsx's own `setDate`:
 * `userEvent.type` simulates per-segment keyboard entry jsdom's date input doesn't
 * actually implement, so the date is set directly via a change event instead. */
async function fillReason(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/reason/i), "Moved to another city");
  fireEvent.change(screen.getByLabelText(/effective date/i), {
    target: { value: "2026-09-15" },
  });
}

beforeEach(() => {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
    buildUser(["students.student.withdraw"]),
  );
});

describe("WithdrawStudentDialog", () => {
  beforeEach(() => {
    mockWithdrawStudent.mockReset();
  });

  it("retries only the ids that failed on a partial bulk failure, showing why each one failed", async () => {
    const keysUsed: Record<string, string> = {};
    mockWithdrawStudent.mockImplementation((id, _input, key) => {
      keysUsed[id] = key;
      if (id === "s1") {
        return Promise.resolve(studentRecord({ id: "s1", status: "withdrawn" }));
      }
      return Promise.reject(
        new ApiError({
          code: "domain_rule_violation",
          status: 422,
          url: "",
          message: "Validation failed.",
          details: [{ field: "non_field", issue: "Student is suspended, not active." }],
        }),
      );
    });

    renderWithProviders(
      <WithdrawStudentDialog
        open
        onOpenChange={jest.fn()}
        studentIds={["s1", "s2"]}
        studentNames={["Ali", "Sara"]}
      />,
    );

    await fillReason(userEvent.setup());
    await userEvent.setup().click(screen.getByRole("button", { name: /withdraw 2/i }));

    expect(await screen.findByText("1 withdrawn, 1 failed")).toBeInTheDocument();
    expect(screen.getByText(/Sara.*Student is suspended, not active\./i)).toBeInTheDocument();

    // Retry: only the failed id ("s2") is resubmitted, with the SAME idempotency key it
    // used the first time — a lost response to a successful withdraw must not turn a
    // retry into a false failure.
    const s2Key = keysUsed.s2;
    mockWithdrawStudent.mockReset();
    mockWithdrawStudent.mockResolvedValueOnce(studentRecord({ id: "s2", status: "withdrawn" }));

    await userEvent.setup().click(screen.getByRole("button", { name: /retry failed/i }));

    expect(mockWithdrawStudent).toHaveBeenCalledTimes(1);
    expect(mockWithdrawStudent).toHaveBeenCalledWith("s2", expect.anything(), s2Key);
  });

  it("refreshes the library too, whose membership the withdrawal suspends", async () => {
    const invalidate = jest.spyOn(QueryClient.prototype, "invalidateQueries");
    mockWithdrawStudent.mockResolvedValue(studentRecord({ id: "s1" }));
    const onOpenChange = jest.fn();
    renderWithProviders(
      <WithdrawStudentDialog
        open
        onOpenChange={onOpenChange}
        studentIds={["s1"]}
        studentNames={["Ali"]}
      />,
    );
    const user = userEvent.setup();
    await fillReason(user);

    await user.click(screen.getByRole("button", { name: /^withdraw$/i }));

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["library"] });
  });

  it("does not double-submit when the form is submitted again while the mutation is still pending", async () => {
    // Reproduces an Enter keypress in the Textarea/Input submitting the form directly —
    // that bypasses the confirm button's own `disabled`/`isLoading` state entirely, since
    // it never goes through a click. Before this fix, a second submit event in flight
    // issued a second, independent withdrawal request for the same student.
    let resolveWithdraw: (value: StudentRecord) => void = () => {};
    mockWithdrawStudent.mockReturnValue(
      new Promise((resolve) => {
        resolveWithdraw = resolve;
      }),
    );

    renderWithProviders(
      <WithdrawStudentDialog
        open
        onOpenChange={jest.fn()}
        studentIds={["s1"]}
        studentNames={["Ali"]}
      />,
    );

    await fillReason(userEvent.setup());
    // `AlertDialogContent` renders through a portal, outside the `container` div
    // `render()` returns — `screen` (which searches the whole document) finds the form
    // the portal actually mounted, `container.querySelector` does not.
    const form = screen.getByLabelText(/reason/i).closest("form");
    if (!form) throw new Error("form not found");

    fireEvent.submit(form);
    // `handleSubmit`'s `mutation.isPending` guard is checked synchronously, before
    // react-hook-form's own (always-async, since `zodResolver` returns a Promise)
    // validation has resolved — so it only protects a submit that arrives AFTER
    // `mutation.mutate()` has actually fired and flipped `isPending` true, not two
    // submits dispatched in the same tick. Wait for the first call to land for real
    // before firing the second, matching what an Enter keypress that lands after the
    // mutation is already in flight actually looks like.
    await waitFor(() => {
      expect(mockWithdrawStudent).toHaveBeenCalledTimes(1);
    });

    fireEvent.submit(form);
    // The guard short-circuits this one synchronously — give any stray async work a
    // tick to settle before asserting the call count stayed at 1.
    await waitFor(() => {
      expect(mockWithdrawStudent).toHaveBeenCalledTimes(1);
    });

    resolveWithdraw(studentRecord({ id: "s1", status: "withdrawn" }));
  });
});

describe("WithdrawStudentDialog — clearance waiver", () => {
  const WAIVER = "Waive the clearance check";
  const BLOCKER = "Cannot withdraw: 1 library book not returned: Emma (ACC-000001).";

  // As `withdraw_student` refuses it: the blockers in one `non_field` detail, the reason in `meta`.
  const clearanceRefusal = () =>
    new ApiError({
      code: "domain_rule_violation",
      status: 422,
      url: "",
      message: "Validation failed.",
      details: [{ field: "non_field", issue: BLOCKER }],
      meta: { reason: "clearance_blocked" },
    });

  function renderFor(...names: string[]) {
    renderWithProviders(
      <>
        <WithdrawStudentDialog
          open
          onOpenChange={jest.fn()}
          studentIds={names.map((name) => name.toLowerCase())}
          studentNames={names}
        />
        <UserLoaded />
      </>,
    );
    return userEvent.setup();
  }

  const signInApprover = () => {
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
      buildUser(["students.student.withdraw", "students.withdrawal.approve"]),
    );
  };

  beforeEach(() => {
    mockWithdrawStudent.mockReset();
  });

  it("offers the waiver only after a clearance refusal, not ticked, and sends it under a new key", async () => {
    signInApprover();
    mockWithdrawStudent.mockRejectedValueOnce(clearanceRefusal());
    const user = renderFor("Ali");
    await screen.findByText(USER_LOADED);
    expect(screen.queryByRole("checkbox", { name: WAIVER })).not.toBeInTheDocument();

    await fillReason(user);
    await user.click(screen.getByRole("button", { name: /^withdraw$/i }));

    expect(await screen.findByText(BLOCKER, { exact: false })).toBeInTheDocument();
    const waiver = await screen.findByRole("checkbox", { name: WAIVER });
    expect(waiver).not.toBeChecked();

    mockWithdrawStudent.mockResolvedValueOnce(studentRecord({ id: "ali" }));
    await user.click(waiver);
    await user.click(screen.getByRole("button", { name: /retry failed/i }));

    await waitFor(() => {
      expect(mockWithdrawStudent).toHaveBeenCalledTimes(2);
    });
    const [first, second] = mockWithdrawStudent.mock.calls;
    expect(first?.[1]).toMatchObject({ waiveClearance: false });
    expect(second?.[1]).toMatchObject({
      waiveClearance: true,
      reason: "Moved to another city",
    });
    expect(second?.[2]).not.toBe(first?.[2]);
  });

  it("sends the waiver only for the students refused for clearance", async () => {
    signInApprover();
    mockWithdrawStudent.mockImplementation((id) =>
      Promise.reject(
        id === "ali"
          ? clearanceRefusal()
          : new ApiError({
              code: "domain_rule_violation",
              status: 422,
              url: "",
              message: "Validation failed.",
              details: [{ field: "non_field", issue: "Student is suspended, not active." }],
            }),
      ),
    );
    const user = renderFor("Ali", "Sara");
    await fillReason(user);
    await user.click(screen.getByRole("button", { name: /withdraw 2/i }));
    await user.click(await screen.findByRole("checkbox", { name: WAIVER }));
    await user.click(screen.getByRole("button", { name: /retry failed/i }));

    await waitFor(() => {
      expect(mockWithdrawStudent).toHaveBeenCalledTimes(4);
    });
    const retried = mockWithdrawStudent.mock.calls
      .slice(2)
      .map(([id, input]) => [id, input.waiveClearance]);
    expect(retried).toEqual([
      ["ali", true],
      ["sara", false],
    ]);
  });

  it("shows the blockers but no waiver to someone who may not approve one", async () => {
    mockWithdrawStudent.mockRejectedValueOnce(clearanceRefusal());
    const user = renderFor("Ali");
    await screen.findByText(USER_LOADED);
    await fillReason(user);
    await user.click(screen.getByRole("button", { name: /^withdraw$/i }));

    expect(await screen.findByText(BLOCKER, { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: WAIVER })).not.toBeInTheDocument();
  });

  it("offers no waiver for another refusal", async () => {
    signInApprover();
    mockWithdrawStudent.mockRejectedValueOnce(
      new ApiError({
        code: "domain_rule_violation",
        status: 422,
        url: "",
        message: "Validation failed.",
        details: [{ field: "non_field", issue: "Student is suspended, not active." }],
      }),
    );
    const user = renderFor("Ali");
    await screen.findByText(USER_LOADED);
    await fillReason(user);
    await user.click(screen.getByRole("button", { name: /^withdraw$/i }));

    expect(await screen.findByText(/suspended, not active/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: WAIVER })).not.toBeInTheDocument();
  });
});

describe("WithdrawStudentDialog — mobile drawer", () => {
  beforeEach(() => {
    mockWithdrawStudent.mockReset();
    setMatchesMobile(true);
  });

  afterEach(() => {
    setMatchesMobile(false);
  });

  it("renders icon-only Cancel/Confirm, found by their full accessible name, and submits on Confirm", async () => {
    mockWithdrawStudent.mockResolvedValue(studentRecord({ id: "s1", status: "withdrawn" }));
    const onOpenChange = jest.fn();

    // `baseElement`, not `container`: the Drawer portals its content to `document.body`,
    // a sibling of `container` — `container.querySelector` can't reach it.
    const { baseElement } = renderWithProviders(
      <WithdrawStudentDialog
        open
        onOpenChange={onOpenChange}
        studentIds={["s1"]}
        studentNames={["Ali"]}
      />,
    );

    expect(baseElement.querySelector('[data-slot="drawer-content"]')).toBeInTheDocument();

    const user = userEvent.setup();
    await fillReason(user);
    await user.click(screen.getByRole("button", { name: /^withdraw$/i }));

    await waitFor(() => {
      expect(mockWithdrawStudent).toHaveBeenCalledWith("s1", expect.anything(), expect.any(String));
    });
  });

  it("names the Confirm button by what it's about to do, including while the withdrawal is in flight", async () => {
    let resolveWithdraw: (value: StudentRecord) => void = () => {};
    mockWithdrawStudent.mockReturnValue(
      new Promise((resolve) => {
        resolveWithdraw = resolve;
      }),
    );

    const { baseElement } = renderWithProviders(
      <WithdrawStudentDialog
        open
        onOpenChange={jest.fn()}
        studentIds={["s1", "s2"]}
        studentNames={["Ali", "Sara"]}
      />,
    );
    expect(baseElement.querySelector('[data-slot="drawer-content"]')).toBeInTheDocument();

    const user = userEvent.setup();
    await fillReason(user);
    const confirm = screen.getByRole("button", { name: /^withdraw 2$/i });
    // Icon-only: no visible "Withdraw 2" text node, only the accessible name above.
    expect(confirm).not.toHaveTextContent(/withdraw/i);
    await user.click(confirm);

    const pending = await screen.findByRole("button", { name: /withdrawing/i });
    expect(pending).toBeDisabled();
    expect(pending).toHaveAttribute("aria-busy", "true");
    // The icon hides itself while pending (Button's own spinner renders alongside
    // `children`, not instead of them) — no LogOut glyph and no spinner competing.
    expect(pending.querySelector("svg")).not.toBeInTheDocument();

    resolveWithdraw(studentRecord({ id: "s1", status: "withdrawn" }));
  });

  it("lets Cancel be found and clicked by its icon-only accessible name", async () => {
    const onOpenChange = jest.fn();
    const { baseElement } = renderWithProviders(
      <WithdrawStudentDialog
        open
        onOpenChange={onOpenChange}
        studentIds={["s1"]}
        studentNames={["Ali"]}
      />,
    );
    expect(baseElement.querySelector('[data-slot="drawer-content"]')).toBeInTheDocument();

    const cancel = screen.getByRole("button", { name: /^cancel$/i });
    expect(cancel).not.toHaveTextContent(/cancel/i);
    await userEvent.setup().click(cancel);

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
