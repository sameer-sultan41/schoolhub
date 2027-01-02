import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { Services } from "@/services";
import { correctionPage } from "@/services/modules/attendance-corrections/__tests__/attendance-corrections-fixtures";
import {
  LATE_REGISTER_ID,
  lateRegister,
  lateRegisterDetail,
  lateRegisterPage,
  MARKED_SINCE_SENT,
  OTHER_LATE_REGISTER_ID,
} from "@/services/modules/late-registers/__tests__/late-registers-fixtures";
import {
  ON_LEAVE_REFUSED_MESSAGE,
  onLeaveBulkMark,
  STUDENT_ID,
} from "@/services/modules/student-attendance/__tests__/student-attendance-fixtures";
import { lastArg, mocked, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

import { CorrectionsScreen } from "../corrections-screen";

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
      attendanceCorrections: ["fetchCorrectionPage", "decideCorrection"],
      lateRegisters: ["fetchLateRegisterPage", "fetchLateRegister", "decideLateRegister"],
    }),
);

const fetchPage = mocked(Services.lateRegisters.fetchLateRegisterPage);
const decide = mocked(Services.lateRegisters.decideLateRegister);
const APPROVE = /^Approve the register of Grade 5 · A,/;
const REJECT = /^Reject the register of Grade 5 · A,/;

/** The signed-in user's own request, for another section. */
const mine = lateRegister({
  id: OTHER_LATE_REGISTER_ID,
  section_name: "B",
  requested_by: buildUser([]).id,
  requested_by_name: "Test User",
});

function refusal(status: number, message: string): ApiError {
  return new ApiError({
    code: "refused",
    message,
    status,
    url: `/late-registers/${LATE_REGISTER_ID}:approve`,
  });
}

async function renderScreen(url = "/attendance/corrections?view=late") {
  setUrl(url);
  const { queryClient } = renderWithClient(
    <>
      <UserLoaded />
      <CorrectionsScreen />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return { user: userEvent.setup(), queryClient };
}

describe("late registers", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mocked(Services.auth.fetchCurrentUser).mockResolvedValue(
      buildUser(["attendance.correction.create", "attendance.correction.approve"]),
    );
    mocked(Services.attendanceCorrections.fetchCorrectionPage).mockResolvedValue(
      correctionPage([]),
    );
    fetchPage.mockResolvedValue(lateRegisterPage([lateRegister(), mine]));
    mocked(Services.lateRegisters.fetchLateRegister).mockResolvedValue(lateRegisterDetail());
  });

  it("is the Corrections screen's second view, kept in the URL", async () => {
    const { user } = await renderScreen("/attendance/corrections");
    expect(fetchPage).not.toHaveBeenCalled();

    await user.click(screen.getByRole("tab", { name: "Late registers" }));

    expect(await screen.findByText("Imran Siddiqui")).toBeInTheDocument();
    expect(urlParam("view")).toBe("late");
  });

  it("asks for the pending ones first, and filters by status", async () => {
    const { user } = await renderScreen();
    await screen.findByText("Imran Siddiqui");
    expect(lastArg(fetchPage)).toMatchObject({ status: "pending", mine: undefined });

    await pick(user, "Status", "Approved");

    await waitFor(() => {
      expect(lastArg(fetchPage)).toMatchObject({ status: "approved" });
    });
    expect(screen.queryByRole("combobox", { name: "Student or staff" })).not.toBeInTheDocument();
  });

  it("counts the marks, and offers no decision on the viewer's own", async () => {
    await renderScreen();
    await screen.findByText("Imran Siddiqui");

    expect(screen.getAllByText("Present 1 · Late 1")).toHaveLength(2);
    expect(screen.getByRole("button", { name: APPROVE })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: REJECT })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^(Approve|Reject) the register of Grade 5 · B/ }),
    ).not.toBeInTheDocument();
  });

  it("lists every student's mark before the decision, a deleted student included", async () => {
    decide.mockResolvedValue(lateRegister({ status: "approved" }));
    const { user, queryClient } = await renderScreen();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");

    await user.click(
      await screen.findByRole("button", { name: "See the register of Grade 5 · A" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Grade 5 · A" });
    const rows = within(await within(sheet).findByRole("list", { name: "Students" })).getAllByRole(
      "listitem",
    );
    expect(rows[0]).toHaveTextContent("Amna Raza");
    expect(rows[0]).toHaveTextContent("In 08:25 · Bus broke down");
    expect(rows[1]).toHaveTextContent("Deleted student");

    await user.click(within(sheet).getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve late register" });
    await user.type(within(dialog).getByLabelText("Note (optional)"), "Seen");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Register approved and saved.");
    });
    expect(decide).toHaveBeenCalledWith(LATE_REGISTER_ID, "approve", "Seen");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["student-attendance"] });
  });

  it("offers no decision in the sheet of the viewer's own register", async () => {
    const { user } = await renderScreen();

    await user.click(
      await screen.findByRole("button", { name: "See the register of Grade 5 · B" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Grade 5 · B" });
    await within(sheet).findByText("Amna Raza");

    expect(within(sheet).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("names the students who stop an approval, and says to reject it", async () => {
    decide.mockRejectedValue(onLeaveBulkMark([STUDENT_ID]));
    const { user, queryClient } = await renderScreen();
    await user.click(await screen.findByRole("button", { name: APPROVE }));
    const dialog = await screen.findByRole("dialog", { name: "Approve late register" });
    await waitFor(() => {
      expect(queryClient.isFetching()).toBe(0);
    });

    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    expect(
      await within(dialog).findByText(
        `${ON_LEAVE_REFUSED_MESSAGE} Students: Amna Raza. Reject this register so it can be sent again.`,
      ),
    ).toBeInTheDocument();
  });

  it("does not say to send it again when the day itself is refused", async () => {
    const closed = "Academic session '2026-27' is closed and cannot be modified.";
    decide.mockRejectedValue(refusal(422, closed));
    const { user } = await renderScreen();
    await user.click(await screen.findByRole("button", { name: APPROVE }));
    const dialog = await screen.findByRole("dialog", { name: "Approve late register" });

    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    expect(await within(dialog).findByText(closed)).toBeInTheDocument();
  });

  it("keeps the server's sentence on a conflict", async () => {
    decide.mockRejectedValue(refusal(409, MARKED_SINCE_SENT));
    const { user } = await renderScreen();
    await user.click(await screen.findByRole("button", { name: APPROVE }));
    const dialog = await screen.findByRole("dialog", { name: "Approve late register" });

    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    expect(await within(dialog).findByText(MARKED_SINCE_SENT)).toBeInTheDocument();
  });
});
