import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { onlineManager } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { toast } from "sonner";

import { Services, type RegisterEntry, type RegisterResult } from "@/services";
import { REQUESTER_ID } from "@/services/modules/attendance-corrections/__tests__/attendance-corrections-fixtures";
import {
  ALREADY_WAITING,
  LATE_REGISTER_ID,
  lateRegister,
} from "@/services/modules/late-registers/__tests__/late-registers-fixtures";
import {
  attendanceRecord,
  onLeaveBulkMark,
  OTHER_STUDENT_ID,
  registerEntry,
  registerMetaWire,
  SECTION_ID,
  SESSION_ID,
  STUDENT_ID,
  ISSUE_ON_LEAVE,
} from "@/services/modules/student-attendance/__tests__/student-attendance-fixtures";
import { toRegisterMeta } from "@/services/modules/student-attendance/student-attendance-helper";
import { mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithProviders } from "@/test-utils";

import { RegisterTable } from "../register-table";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (domains: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({
      auth: ["fetchCurrentUser"],
      studentAttendance: ["fetchRegister", "bulkMark"],
      attendanceCorrections: ["requestCorrection"],
      lateRegisters: ["sendLateRegister", "cancelLateRegister"],
    }),
);

const DATE = "2026-10-10";
const fetchRegister = mocked(Services.studentAttendance.fetchRegister);
const send = mocked(Services.lateRegisters.sendLateRegister);
const cancel = mocked(Services.lateRegisters.cancelLateRegister);

/** Bilal already has a record, so only Amna can be sent. */
const bilalMarked = registerEntry({
  student_id: OTHER_STUDENT_ID,
  student_name: "Bilal Khan",
  record: attendanceRecord({
    student_id: OTHER_STUDENT_ID,
    student_name: "Bilal Khan",
    is_locked: true,
  }),
});

function lockedRegister(
  entries: RegisterEntry[] = [registerEntry(), bilalMarked],
  meta: Record<string, unknown> = {},
): RegisterResult {
  return { entries, meta: toRegisterMeta(registerMetaWire({ is_locked: true, ...meta })) };
}

function waitingFrom(requestedBy: string) {
  return {
    late_register: {
      id: LATE_REGISTER_ID,
      requested_by: requestedBy,
      requested_by_name: "Imran Siddiqui",
      created_at: "2026-10-12T09:00:00Z",
    },
  };
}

function refusal(status: number, message: string): ApiError {
  return new ApiError({ code: "conflict", message, status, url: "/late-registers" });
}

function asUser(...keys: PermissionKey[]) {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
    buildUser(["attendance.student-attendance.mark", ...keys]),
  );
}

async function renderRegister(): Promise<UserEvent> {
  renderWithProviders(
    <>
      <UserLoaded />
      <RegisterTable sectionId={SECTION_ID} date={DATE} periodId="" />
    </>,
  );
  await screen.findByText(USER_LOADED);
  await screen.findByText("Amna Raza");
  return userEvent.setup();
}

async function openSendDialog(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Mark all present" }));
  await user.click(screen.getByRole("button", { name: "Send for approval" }));
  return screen.findByRole("dialog", { name: "Send register for approval" });
}

async function sendWithReason(user: UserEvent, dialog: HTMLElement, reason: string) {
  await user.type(within(dialog).getByLabelText("Reason"), reason);
  await user.click(within(dialog).getByRole("button", { name: "Send register" }));
}

describe("a locked day's register", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    asUser("attendance.correction.create");
    fetchRegister.mockResolvedValue(lockedRegister());
  });

  it("sends only the unmarked students, with the reason, and never submits directly", async () => {
    send.mockResolvedValue(lateRegister());
    const user = await renderRegister();

    await sendWithReason(user, await openSendDialog(user), "  I was away  ");

    await waitFor(() => {
      expect(send).toHaveBeenCalledWith(
        {
          sectionId: SECTION_ID,
          attendanceDate: DATE,
          periodId: null,
          academicSessionId: SESSION_ID,
          entries: [expect.objectContaining({ studentId: STUDENT_ID, status: "present" })],
          reason: "I was away",
        },
        expect.any(String),
      );
    });
    expect(toast.success).toHaveBeenCalledWith("Register sent for approval.");
    expect(Services.studentAttendance.bulkMark).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(fetchRegister).toHaveBeenCalledTimes(2);
    });
  });

  it("asks for a reason before sending", async () => {
    const user = await renderRegister();
    const dialog = await openSendDialog(user);

    await user.click(within(dialog).getByRole("button", { name: "Send register" }));

    expect(
      await within(dialog).findByText("Give a reason for the late register."),
    ).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it("retries a dropped request under the same key, and a new reason under a new one", async () => {
    send.mockRejectedValue(refusal(0, "Network request failed"));
    const user = await renderRegister();
    const dialog = await openSendDialog(user);

    await sendWithReason(user, dialog, "Away");
    await within(dialog).findByRole("alert");
    await user.click(within(dialog).getByRole("button", { name: "Send register" }));
    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(2);
    });
    await sendWithReason(user, dialog, " all day");
    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(3);
    });

    const keys = send.mock.calls.map(([, key]) => key);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it("reloads into the waiting notice when another teacher sent it first", async () => {
    fetchRegister
      .mockResolvedValueOnce(lockedRegister())
      .mockResolvedValue(lockedRegister(undefined, waitingFrom(REQUESTER_ID)));
    send.mockRejectedValue(refusal(409, ALREADY_WAITING));
    const user = await renderRegister();

    await sendWithReason(user, await openSendDialog(user), "Away");

    expect(
      await screen.findByText(`${ALREADY_WAITING} The register has been reloaded.`),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/^Imran Siddiqui sent this register for approval on/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the marks, and asks to send them, when the day locks while it is open", async () => {
    const locked = "This day is locked. Send the register for approval.";
    fetchRegister
      .mockResolvedValueOnce(lockedRegister([registerEntry()], { is_locked: false }))
      .mockResolvedValue(lockedRegister([registerEntry()]));
    mocked(Services.studentAttendance.bulkMark).mockRejectedValue(refusal(409, locked));
    const user = await renderRegister();

    await user.click(screen.getByRole("button", { name: "Mark all present" }));
    await user.click(screen.getByRole("button", { name: "Submit" }));

    // The whole sentence: nothing here can be submitted again.
    expect(
      await screen.findByText(`${locked} The register has been reloaded.`),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send for approval" })).toBeEnabled();
    expect(screen.getByRole("radio", { name: "Present" })).toBeChecked();
  });

  it("offers Submit again when the day was opened while the dialog was up", async () => {
    const open = "This day is still open; submit the register instead.";
    fetchRegister
      .mockResolvedValueOnce(lockedRegister())
      .mockResolvedValue(lockedRegister([registerEntry()], { is_locked: false }));
    send.mockRejectedValue(
      new ApiError({
        code: "domain_rule_violation",
        message: open,
        status: 422,
        url: "/late-registers",
        details: [{ field: "attendance_date", issue: open }],
      }),
    );
    const user = await renderRegister();

    await sendWithReason(user, await openSendDialog(user), "Away");

    expect(await screen.findByRole("button", { name: "Submit" })).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent(open);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("drops the conflict notice once the waiting request is withdrawn", async () => {
    fetchRegister
      .mockResolvedValueOnce(lockedRegister())
      .mockResolvedValueOnce(lockedRegister(undefined, waitingFrom(buildUser([]).id)))
      .mockResolvedValue(lockedRegister());
    send.mockRejectedValue(refusal(409, ALREADY_WAITING));
    cancel.mockResolvedValue(lateRegister({ status: "cancelled" }));
    const user = await renderRegister();
    await sendWithReason(user, await openSendDialog(user), "Away");

    await user.click(await screen.findByRole("button", { name: "Withdraw request" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Withdraw this request?" });
    await user.click(within(dialog).getByRole("button", { name: "Withdraw request" }));

    await screen.findByRole("radiogroup", { name: "Status for Amna Raza" });
    expect(screen.queryByText(new RegExp(ALREADY_WAITING))).not.toBeInTheDocument();
  });

  it("fails at once offline, instead of holding the dialog until the connection returns", async () => {
    send.mockRejectedValue(refusal(0, "Network request failed"));
    const user = await renderRegister();
    const dialog = await openSendDialog(user);
    onlineManager.setOnline(false);

    try {
      await sendWithReason(user, dialog, "Away");

      expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Send register" })).toBeEnabled();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("shows a refused student on the register, not in the dialog", async () => {
    send.mockRejectedValue(onLeaveBulkMark([STUDENT_ID]));
    const user = await renderRegister();

    await sendWithReason(user, await openSendDialog(user), "Away");

    expect(await screen.findByText(ISSUE_ON_LEAVE)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("is read-only, with the reason why, for someone who may not ask for corrections", async () => {
    asUser();
    await renderRegister();

    expect(
      screen.getByText(/Someone who may ask for corrections has to send this register/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send for approval" })).not.toBeInTheDocument();
  });

  it("is read-only while someone else's request waits, with nothing to withdraw", async () => {
    fetchRegister.mockResolvedValue(lockedRegister(undefined, waitingFrom(REQUESTER_ID)));
    await renderRegister();

    expect(
      screen.getByText(/^Imran Siddiqui sent this register for approval on/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Withdraw request" })).not.toBeInTheDocument();
  });

  it("lets the sender withdraw and fill it in again", async () => {
    fetchRegister
      .mockResolvedValueOnce(lockedRegister(undefined, waitingFrom(buildUser([]).id)))
      .mockResolvedValue(lockedRegister());
    cancel.mockResolvedValue(lateRegister({ status: "cancelled" }));
    const user = await renderRegister();

    await user.click(screen.getByRole("button", { name: "Withdraw request" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Withdraw this request?" });
    await user.click(within(dialog).getByRole("button", { name: "Withdraw request" }));

    expect(
      await screen.findByRole("radiogroup", { name: "Status for Amna Raza" }),
    ).toBeInTheDocument();
    expect(cancel).toHaveBeenCalledWith(LATE_REGISTER_ID);
  });

  it("keeps the server's sentence when it was decided before the withdrawal", async () => {
    const decided = "This register was already approved.";
    fetchRegister
      .mockResolvedValueOnce(lockedRegister(undefined, waitingFrom(buildUser([]).id)))
      .mockResolvedValue(lockedRegister());
    cancel.mockRejectedValue(refusal(409, decided));
    const user = await renderRegister();

    await user.click(screen.getByRole("button", { name: "Withdraw request" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Withdraw this request?" });
    await user.click(within(dialog).getByRole("button", { name: "Withdraw request" }));

    await waitFor(() => {
      expect(fetchRegister).toHaveBeenCalledTimes(2);
    });
    expect(within(dialog).getByText(decided)).toBeInTheDocument();
  });
});
