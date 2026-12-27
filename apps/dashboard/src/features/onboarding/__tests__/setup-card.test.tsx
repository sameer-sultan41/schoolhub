import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor } from "@testing-library/react";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { onboardingRecord, SKIPPABLE_STEP_KEYS } from "@/test-fixtures/onboarding";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithClient, renderWithProviders } from "@/test-utils";

import { SetupCard } from "../setup-card";

jest.mock("@/services", () => ({
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    onboarding: { fetchOnboarding: jest.fn() },
  },
}));

const mockFetchCurrentUser = Services.auth.fetchCurrentUser as jest.MockedFunction<
  typeof Services.auth.fetchCurrentUser
>;
const mockFetchOnboarding = Services.onboarding.fetchOnboarding as jest.MockedFunction<
  typeof Services.onboarding.fetchOnboarding
>;

/** `school_admin`'s setup keys (`school_organization/permissions.py`). */
const SCHOOL_ADMIN: PermissionKey[] = [
  "school.settings.view",
  "school.settings.update",
  "school.campus.create",
  "school.academic-session.create",
  "school.academic-session.activate",
  "school.class.create",
  "school.section.create",
  "school.subject.create",
];

/** `it_admin`'s setup-relevant keys: the settings keys (`CONFIG_MANAGERS`), `STRUCTURE_IO`
 * (`school_organization/permissions.py`) and `STUDENT_IO` (`student_management/permissions.py`). */
const IT_ADMIN: PermissionKey[] = [
  "school.settings.view",
  "school.settings.update",
  "school.structure.import",
  "school.structure.export",
  "students.student.import",
  "students.student.export",
];

function renderCard() {
  renderWithProviders(
    <>
      <SetupCard />
      <UserLoaded />
    </>,
  );
}

describe("setup card", () => {
  beforeEach(() => {
    mockFetchCurrentUser.mockReset().mockResolvedValue(buildUser(SCHOOL_ADMIN));
    mockFetchOnboarding.mockReset();
  });

  it("shows the progress and links to the first step the viewer can act on", async () => {
    mockFetchOnboarding.mockResolvedValue(
      onboardingRecord({ done: ["profile", "campuses"], skipped: ["students"] }),
    );

    renderCard();

    expect(await screen.findByText("Finish setting up")).toBeInTheDocument();
    expect(screen.getByText("3 of 15 steps done")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Setup progress" })).toHaveAttribute(
      "aria-valuenow",
      "20",
    );
    expect(screen.getByRole("link", { name: "Continue setup" })).toHaveAttribute(
      "href",
      "/setup?step=academic_session",
    );
  });

  it("is hidden once setup is completed", async () => {
    mockFetchOnboarding.mockResolvedValue(
      onboardingRecord({
        done: ["profile", "campuses", "academic_session", "classes", "subjects", "go_live"],
        skipped: [...SKIPPABLE_STEP_KEYS],
        completedAt: "2026-11-16T10:00:00Z",
      }),
    );

    renderCard();

    await screen.findByText(USER_LOADED);
    await waitFor(() => {
      expect(mockFetchOnboarding).toHaveBeenCalled();
    });
    expect(screen.queryByText("Finish setting up")).not.toBeInTheDocument();
  });

  it("stays hidden after going live even if a step later comes undone", async () => {
    mockFetchOnboarding.mockResolvedValue(
      onboardingRecord({ done: ["profile"], completedAt: "2026-11-16T10:00:00Z" }),
    );

    renderCard();

    await screen.findByText(USER_LOADED);
    await waitFor(() => {
      expect(mockFetchOnboarding).toHaveBeenCalled();
    });
    expect(screen.queryByText("Finish setting up")).not.toBeInTheDocument();
  });

  it("shows an it_admin the student import, the one remaining step of theirs", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser(IT_ADMIN));
    mockFetchOnboarding.mockResolvedValue(onboardingRecord({ done: ["profile"] }));

    renderCard();

    expect(await screen.findByText("Finish setting up")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Continue setup" })).toHaveAttribute(
      "href",
      "/setup?step=students",
    );
  });

  it("is hidden for an it_admin once the student import is settled", async () => {
    // Every step left (campuses, sessions, classes, subjects, fees, staff, parents, go live, ...) needs a key
    // `it_admin` does not hold.
    mockFetchCurrentUser.mockResolvedValue(buildUser(IT_ADMIN));
    mockFetchOnboarding.mockResolvedValue(
      onboardingRecord({ done: ["profile"], skipped: ["students"] }),
    );

    renderCard();

    await screen.findByText(USER_LOADED);
    await waitFor(() => {
      expect(mockFetchOnboarding).toHaveBeenCalled();
    });
    expect(screen.queryByText("Finish setting up")).not.toBeInTheDocument();
  });

  it("never asks for the checklist without the settings view key", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser(["school.campus.create"]));

    renderCard();

    await screen.findByText(USER_LOADED);
    expect(mockFetchOnboarding).not.toHaveBeenCalled();
    expect(screen.queryByText("Finish setting up")).not.toBeInTheDocument();
  });

  it("reads the checklist afresh each time it mounts, since other screens change it", async () => {
    mockFetchOnboarding.mockResolvedValue(onboardingRecord({ done: ["profile"] }));
    const { rerender } = renderWithClient(<SetupCard />);
    expect(await screen.findByText("1 of 15 steps done")).toBeInTheDocument();

    // A linked step (fees, staff, students) was finished elsewhere; the card comes back.
    mockFetchOnboarding.mockResolvedValue(onboardingRecord({ done: ["profile", "campuses"] }));
    rerender(<></>);
    rerender(<SetupCard />);

    expect(await screen.findByText("2 of 15 steps done")).toBeInTheDocument();
    expect(mockFetchOnboarding).toHaveBeenCalledTimes(2);
  });

  it("stops reading the checklist once setup is completed, since the card can never return", async () => {
    mockFetchOnboarding.mockResolvedValue(
      onboardingRecord({ done: ["profile"], completedAt: "2026-11-16T10:00:00Z" }),
    );
    const { rerender, queryClient } = renderWithClient(<SetupCard />);
    await waitFor(() => {
      expect(queryClient.getQueryState(queryKeys.onboarding())?.status).toBe("success");
    });

    rerender(<></>);
    rerender(
      <>
        <SetupCard />
        <UserLoaded />
      </>,
    );

    // The user is cached, so a remount would have asked for the checklist by now.
    await screen.findByText(USER_LOADED);
    expect(mockFetchOnboarding).toHaveBeenCalledTimes(1);
  });
});
