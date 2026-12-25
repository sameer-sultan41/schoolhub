import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { buildHrSettingsUpdate, hrSettingsToFormValues } from "../hr-settings-helper";
import type { HrSettings } from "../hr-settings-type";
import { createHrSettingsSchema } from "../hr-settings.schema";

const mockGet = jest.fn();
const mockPatch = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: jest.fn(),
      put: jest.fn(),
      patch: mockPatch,
      delete: jest.fn(),
      refresh: jest.fn(),
    })),
  };
});

const SETTINGS: HrSettings = {
  leave_year: { basis: "fiscal", start_month: 7 },
  default_leave_approval_chain: [{ kind: "any" }],
  escalation_days: 3,
  coverage_min_ratio: 0.5,
  anomaly_rules: { sick_leave_type_ids: ["t1"] },
  leave_year_locked: false,
};

describe("hr-settings", () => {
  it("reads the fallback single 'any' step as Any approver", () => {
    expect(hrSettingsToFormValues(SETTINGS)).toEqual({
      basis: "fiscal",
      start_month: "7",
      escalation_days: "3",
      coverage_min_ratio: "0.5",
      use_any_approver: true,
      default_leave_approval_chain: [],
    });
  });

  it("patches the fields it edits, clearing the chain for Any approver and leaving out the anomaly rules", () => {
    const body = buildHrSettingsUpdate(hrSettingsToFormValues(SETTINGS));
    expect(body).toEqual({
      leave_year: { basis: "fiscal", start_month: 7 },
      default_leave_approval_chain: null,
      escalation_days: 3,
      coverage_min_ratio: 0.5,
    });
    expect(body).not.toHaveProperty("anomaly_rules");
    const ownChain = {
      ...hrSettingsToFormValues(SETTINGS),
      use_any_approver: false,
      default_leave_approval_chain: [{ kind: "reports_to" as const, role_id: "" }],
    };
    expect(buildHrSettingsUpdate(ownChain).default_leave_approval_chain).toEqual([
      { kind: "reports_to" },
    ]);
  });

  it("refuses a ratio outside (0, 1] and an escalation under a day", () => {
    const schema = createHrSettingsSchema({ wholeNumber: "w", ratio: "r", chain: "c" });
    const values = hrSettingsToFormValues(SETTINGS);
    expect(schema.safeParse(values).success).toBe(true);
    expect(schema.safeParse({ ...values, coverage_min_ratio: "0" }).success).toBe(false);
    expect(schema.safeParse({ ...values, coverage_min_ratio: "1.5" }).success).toBe(false);
    expect(schema.safeParse({ ...values, escalation_days: "0" }).success).toBe(false);
    expect(schema.safeParse({ ...values, use_any_approver: false }).success).toBe(false);
  });

  it("reads and patches /hr-settings", async () => {
    const { fetchHrSettings, updateHrSettings } = await import("../hr-settings-service");
    mockGet.mockResolvedValue({ data: SETTINGS });
    mockPatch.mockResolvedValue({ data: SETTINGS });

    await expect(fetchHrSettings()).resolves.toEqual(SETTINGS);
    await updateHrSettings({ escalation_days: 4 });

    expect(mockGet).toHaveBeenCalledWith("/hr-settings");
    expect(mockPatch).toHaveBeenCalledWith("/hr-settings", { escalation_days: 4 });
  });
});
