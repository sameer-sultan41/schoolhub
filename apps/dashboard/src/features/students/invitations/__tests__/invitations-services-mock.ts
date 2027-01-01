import { servicesMock } from "@/test-fixtures/services-mock";

export const invitationsServicesMock = () =>
  servicesMock({
    auth: ["fetchCurrentUser"],
    dashboard: ["fetchCampuses"],
    files: ["uploadFile"],
    guardianInvitations: [
      "fetchInvitationPage",
      "fetchInvitationSelection",
      "fetchInvitationSummary",
      "sendInvitations",
    ],
    guardians: ["fetchGuardianById", "updateGuardian"],
    jobs: ["fetchJob"],
    students: ["fetchStudentById"],
    schoolOrganization: ["fetchClasses", "fetchSections"],
  });
