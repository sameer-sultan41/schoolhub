import { makeTenant } from "@/test-utils";
import { admissionsEnabled, hostsAdmissionsForm, isTrackingPath } from "../admissions-page";

describe("admissionsEnabled", () => {
  it("follows the module key in the tenant's enabled modules", () => {
    expect(admissionsEnabled(makeTenant({ enabled_modules: ["module.admissions"] }))).toBe(true);
    expect(admissionsEnabled(makeTenant({ enabled_modules: ["module.website_cms"] }))).toBe(false);
    expect(admissionsEnabled(makeTenant({ enabled_modules: [] }))).toBe(false);
  });
});

describe("isTrackingPath", () => {
  it("matches the tracking page, query and fragment aside, and nothing near it", () => {
    expect(isTrackingPath("/admissions/track")).toBe(true);
    expect(isTrackingPath("/admissions/track?x=1")).toBe(true);
    expect(isTrackingPath("/admissions/track#t=abc")).toBe(true);
    expect(isTrackingPath("/admissions")).toBe(false);
    expect(isTrackingPath("/admissions/tracker")).toBe(false);
  });
});

describe("hostsAdmissionsForm", () => {
  it("is true for an application form or an admission enquiry form", () => {
    expect(hostsAdmissionsForm({ sections: [{ type: "application_form", props: {} }] })).toBe(true);
    expect(
      hostsAdmissionsForm({
        sections: [{ type: "contact_form", props: { form: "admission_enquiry" } }],
      }),
    ).toBe(true);
  });

  it("is false for other sections, the plain contact form and malformed props", () => {
    expect(hostsAdmissionsForm({ sections: [{ type: "hero", props: {} }] })).toBe(false);
    expect(
      hostsAdmissionsForm({ sections: [{ type: "contact_form", props: { form: "contact" } }] }),
    ).toBe(false);
    expect(hostsAdmissionsForm({ sections: [{ type: "contact_form", props: null }] })).toBe(false);
    expect(hostsAdmissionsForm({ sections: [] })).toBe(false);
  });
});
