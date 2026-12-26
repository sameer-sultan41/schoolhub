import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { DESIGNATION_LEVEL_MAX } from "../designations-constant";
import {
  buildDesignationChanges,
  buildDesignationInput,
  designationToFormValues,
} from "../designations-helper";
import type { DesignationRecord } from "../designations-type";
import { createDesignationFormSchema } from "../designations.schema";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockDelete = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: mockPatch,
      delete: mockDelete,
      refresh: jest.fn(),
    })),
  };
});

const record: DesignationRecord = {
  id: "d1",
  name: "Monitor",
  code: null,
  description: "Corridors",
  level: 4,
  is_active: true,
  created_at: "2026-08-01T00:00:00Z",
  updated_at: "2026-08-01T00:00:00Z",
};

describe("designations", () => {
  it("lists one page, inactive ones included in what can be asked for", async () => {
    const service = await import("../designations-service");
    mockGet.mockResolvedValue({ data: [], meta: {} });

    await service.fetchDesignationPage({
      page: 2,
      pageSize: 25,
      search: "mon",
      ordering: "-level",
      isActive: false,
    });

    expect(mockGet).toHaveBeenCalledWith("/designations", {
      query: { page: 2, page_size: 25, search: "mon", ordering: "-level", is_active: false },
    });
  });

  it("writes to the list and detail paths", async () => {
    const service = await import("../designations-service");
    mockPost.mockResolvedValue({ data: record });
    mockPatch.mockResolvedValue({ data: record });
    mockDelete.mockResolvedValue({ data: null });
    const input = buildDesignationInput(designationToFormValues(record));

    await service.createDesignation(input);
    await service.updateDesignation("d1", { is_active: false });
    await service.deleteDesignation("d1");

    expect(mockPost).toHaveBeenCalledWith("/designations", input);
    expect(mockPatch).toHaveBeenCalledWith("/designations/d1", { is_active: false });
    expect(mockDelete).toHaveBeenCalledWith("/designations/d1");
  });

  it("sends an edit's changed fields only", () => {
    const values = designationToFormValues(record);

    expect(buildDesignationChanges(values, record)).toEqual({});
    expect(buildDesignationChanges({ ...values, level: "", code: "MON" }, record)).toEqual({
      level: null,
      code: "MON",
    });
  });

  it("accepts a level from 1 to the column's limit, or none", () => {
    const schema = createDesignationFormSchema({ required: "r", levelInvalid: "l" });
    const accepts = (level: string) =>
      schema.safeParse({ ...designationToFormValues(record), level }).success;

    expect(["", "1", String(DESIGNATION_LEVEL_MAX)].every(accepts)).toBe(true);
    expect(["0", "-1", "1.5", String(DESIGNATION_LEVEL_MAX + 1)].some(accepts)).toBe(false);
  });
});
