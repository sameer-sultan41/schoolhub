import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { toStudentChargesQueryParams } from "../student-charges-helper";
import { createBillChargesSchema } from "../student-charges.schema";

const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({ get: mockGet, post: mockPost })),
  };
});

describe("student charges", () => {
  it("sends only the filters given, under the API's names", () => {
    expect(
      toStudentChargesQueryParams({ status: "pending", search: "", pageSize: 25, cursor: "c2" }),
    ).toEqual({ status: "pending", page_size: 25, cursor: "c2" });
  });

  it("waives by id, and bills by student with the key", async () => {
    const service = await import("../student-charges-service");
    const input = { academic_session: "s1", through: "2026-10-01" };
    mockPost.mockResolvedValueOnce({ data: { id: "c1" } }).mockResolvedValueOnce({ data: null });

    await service.waiveStudentCharge("c1", "Hardship");
    await expect(service.invoiceStudentCharges("st1", input, "key-1")).resolves.toBeNull();

    expect(mockPost.mock.calls).toEqual([
      ["/student-charges/c1:waive", { reason: "Hardship" }],
      ["/students/st1:invoice-charges", input, { idempotencyKey: "key-1" }],
    ]);
  });

  it.each([
    ["2026-10", true],
    ["2026-13", false],
    ["October", false],
    ["", false],
  ])("takes %j as a month: %s", (through, isValid) => {
    const schema = createBillChargesSchema({ required: "required", monthInvalid: "month" });

    expect(schema.safeParse({ student: "st1", academic_session: "s1", through }).success).toBe(
      isValid,
    );
  });
});
