import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  appliesToFilter,
  buildLeaveTypeInput,
  leaveTypeToFormValues,
  toLeaveTypeQueryParams,
} from "../leave-types-helper";
import type { LeaveTypeRecord } from "../leave-types-type";
import { createLeaveTypeFormSchema } from "../leave-types.schema";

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

describe("leave-types", () => {
  it("sends only the filters given, under the API's names", () => {
    expect(toLeaveTypeQueryParams({ search: "", appliesTo: "staff", pageSize: 25 })).toEqual({
      applies_to: "staff",
      page_size: 25,
    });
    expect(appliesToFilter("all")).toBeUndefined();
    expect(appliesToFilter("both")).toBe("both");
  });

  it("sends a blank longest run as no limit", () => {
    const values = { ...leaveTypeToFormValues(), name: "Casual", code: "CL" };
    expect(buildLeaveTypeInput(values).max_consecutive_days).toBeNull();
    expect(buildLeaveTypeInput({ ...values, max_consecutive_days: "5" }).max_consecutive_days).toBe(
      5,
    );
  });

  it("starts an edit from the record", () => {
    const record = {
      id: "t1",
      name: "Sick",
      code: "SL",
      max_consecutive_days: 3,
    } as LeaveTypeRecord;
    expect(leaveTypeToFormValues(record)).toMatchObject({
      name: "Sick",
      max_consecutive_days: "3",
      applies_to: "both",
    });
  });

  it("refuses a longest run that is not a whole number above zero", () => {
    const schema = createLeaveTypeFormSchema({ required: "r", wholeNumberInvalid: "w" });
    const values = { ...leaveTypeToFormValues(), name: "Casual", code: "CL" };
    expect(schema.safeParse(values).success).toBe(true);
    expect(schema.safeParse({ ...values, max_consecutive_days: "0" }).success).toBe(false);
    expect(schema.safeParse({ ...values, name: " " }).success).toBe(false);
  });

  it("calls the catalogue's list and detail paths", async () => {
    const service = await import("../leave-types-service");
    mockGet.mockResolvedValue({ data: [], meta: {} });
    mockPost.mockResolvedValue({ data: { id: "t1" } });
    mockPatch.mockResolvedValue({ data: { id: "t1" } });
    mockDelete.mockResolvedValue({ data: null });
    const input = buildLeaveTypeInput({ ...leaveTypeToFormValues(), name: "Casual", code: "CL" });

    await service.fetchLeaveTypePage({ search: "cas" });
    await service.createLeaveType(input);
    await service.updateLeaveType("t1", input);
    await service.deleteLeaveType("t1");

    expect(mockGet.mock.calls[0]?.[0]).toBe("/leave-types");
    expect(mockPost).toHaveBeenCalledWith("/leave-types", input);
    expect(mockPatch).toHaveBeenCalledWith("/leave-types/t1", input);
    expect(mockDelete).toHaveBeenCalledWith("/leave-types/t1");
  });
});
