import { localInputToIso } from "@/lib/helpers";
import {
  activityToIsActive,
  bytesToGib,
  formatLimit,
  limitsFromText,
  parseLimit,
  readOverUsage,
  statusFilterToStatus,
  tenantUpdateBody,
  toPlanQueryParams,
  toTenantQueryParams,
} from "../platform-helper";

describe("platform-helper", () => {
  it("sends an edit's timezone and currency only when they changed, and the slug only in provisioning", () => {
    const values = {
      name: "City School",
      slug: "city",
      contact_name: "Ayesha Khan",
      contact_email: "owner@cityschool.test",
      contact_phone: "",
      timezone: "Asia/Karachi",
      currency: "PKR",
    };
    const contact = {
      name: "City School",
      contact_name: "Ayesha Khan",
      contact_email: "owner@cityschool.test",
      contact_phone: "",
    };

    expect(
      tenantUpdateBody(values, { status: "active", timezone: "Asia/Karachi", currency: "PKR" }),
    ).toEqual(contact);
    expect(
      tenantUpdateBody(values, { status: "provisioning", timezone: "UTC", currency: "USD" }),
    ).toEqual({ ...contact, slug: "city", timezone: "Asia/Karachi", currency: "PKR" });
  });

  it("reads only well-formed breaches out of meta.over_usage", () => {
    // `apps/api/apps/platform_admin/usage/limits.py`'s `breaches`, plus junk the reader drops.
    const meta = {
      over_usage: [
        {
          tenant_id: "t1",
          tenant_name: "City School",
          slug: "city-school",
          metric: "students",
          limit: 100,
          usage: 320,
        },
        { tenant_id: "t2", metric: "staff", limit: "10", usage: 12 },
        null,
      ],
    };

    expect(readOverUsage(meta)).toEqual([
      {
        tenant_id: "t1",
        tenant_name: "City School",
        slug: "city-school",
        metric: "students",
        limit: 100,
        usage: 320,
      },
    ]);
    expect(readOverUsage({})).toEqual([]);
    expect(readOverUsage({ over_usage: "nope" })).toEqual([]);
  });

  it("treats a blank limit as unlimited, both ways", () => {
    expect(parseLimit("  ")).toBeNull();
    expect(parseLimit("250")).toBe(250);
    expect(formatLimit(null)).toBe("");
    expect(formatLimit(undefined)).toBe("");
    expect(formatLimit(0)).toBe("0");
    expect(limitsFromText(["students", "staff"], { students: "5", staff: "" })).toEqual({
      students: 5,
      staff: null,
    });
  });

  it("maps the list filters to the API's query", () => {
    expect(statusFilterToStatus("all")).toBeUndefined();
    expect(statusFilterToStatus("bogus")).toBeUndefined();
    expect(statusFilterToStatus("past_due")).toBe("past_due");
    expect(activityToIsActive("active")).toBe(true);
    expect(activityToIsActive("retired")).toBe(false);
    expect(activityToIsActive("all")).toBeUndefined();
    expect(toTenantQueryParams({ search: "", currentPlan: "" })).toEqual(
      expect.objectContaining({ search: undefined, current_plan: undefined }),
    );
    expect(toPlanQueryParams({ isActive: true })).toEqual(
      expect.objectContaining({ is_active: true }),
    );
  });

  it("converts storage bytes to GiB and a local date-time to an instant", () => {
    expect(bytesToGib(3 * 1024 ** 3)).toBe(3);
    expect(localInputToIso("")).toBeNull();
    expect(localInputToIso("not a date")).toBeNull();
    expect(localInputToIso("2026-12-01T09:30")).toBe(new Date("2026-12-01T09:30").toISOString());
  });
});
