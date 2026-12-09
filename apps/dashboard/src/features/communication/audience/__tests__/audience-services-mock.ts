import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the audience field tests share (see `servicesMock`). */
export function audienceServicesMock() {
  return servicesMock({
    schoolOrganization: ["fetchClasses", "fetchSections", "fetchActiveSections"],
  });
}
