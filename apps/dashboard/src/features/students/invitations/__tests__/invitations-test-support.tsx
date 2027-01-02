import type { PermissionKey } from "@schoolhub/types";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services, type GuardianInvitationRow } from "@/services";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import { buildUser, renderWithClient, setUrl } from "@/test-utils";

import { InvitationsTable } from "../invitations-table";

export const api = Services.guardianInvitations;
export const JOB_ID = "job-1";
export const SCHOOL_ADMIN: PermissionKey[] = [
  "students.portal-account.invite",
  "students.guardian.view",
  "students.guardian.update",
];

export function invitationRow(
  overrides: Partial<GuardianInvitationRow> = {},
): GuardianInvitationRow {
  return {
    id: "g1",
    version: "v1",
    first_name: "Ayesha",
    last_name: "Raza",
    email: "ayesha@example.test",
    phone: "0300-0000001",
    children: [
      {
        id: "s1",
        name: "Bilal Raza",
        class_name: "Grade 1",
        section_name: "Blue",
        has_portal_access: true,
      },
    ],
    has_other_children: false,
    portal_status: "none",
    state: "ready",
    problem: null,
    ...overrides,
  };
}

export const AYESHA = invitationRow();
export const OMAR = invitationRow({ id: "g2", version: "v2", first_name: "Omar", phone: "0300-2" });
export const NO_EMAIL = invitationRow({
  id: "g3",
  version: "v3",
  first_name: "Sana",
  email: null,
  state: "problem",
  problem: "no_email",
});

export function sendingJob(overrides: Partial<BackgroundJobRecord> = {}): BackgroundJobRecord {
  const now = new Date().toISOString();
  return {
    id: JOB_ID,
    job_type: "students.portal-invitations",
    status: "running",
    progress: 40,
    result: null,
    error: null,
    created_at: now,
    started_at: now,
    ...overrides,
  };
}

/** The list's reads for a school with `rows` on its only page. */
export function stubInvitations(rows = [AYESHA, OMAR], permissions = SCHOOL_ADMIN) {
  jest.clearAllMocks();
  window.sessionStorage.clear();
  setUrl("/students/invitations");
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser(permissions));
  mocked(Services.dashboard.fetchCampuses).mockResolvedValue([]);
  mocked(Services.schoolOrganization.fetchClasses).mockResolvedValue([]);
  mocked(Services.schoolOrganization.fetchSections).mockResolvedValue([]);
  mocked(api.fetchInvitationPage).mockResolvedValue(numberedPage(rows));
  mocked(api.fetchInvitationSummary).mockResolvedValue({
    states: { ready: 2, resend: 0, problem: 1, invited: 0, active: 0, inactive: 0 },
    problems: { no_email: 1, not_eligible: 0, email_in_use: 0, email_shared: 0 },
  });
  mocked(api.sendInvitations).mockResolvedValue({ jobId: JOB_ID });
  mocked(Services.jobs.fetchJob).mockResolvedValue(sendingJob());
}

export function renderInvitations() {
  return { user: userEvent.setup(), ...renderWithClient(<InvitationsTable />) };
}

export const tick = (name: string) => screen.findByRole("checkbox", { name: `Select ${name}` });
