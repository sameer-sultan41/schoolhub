import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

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
      downloadBlob: jest.fn(),
    })),
  };
});

const PAGE = {
  data: [{ id: "d1" }],
  meta: { pagination: { next_cursor: null, previous_cursor: null, page_size: 25 } },
};

describe("delivery-logs-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
  });

  it("listDeliveryLogs GETs the list with every filter mapped to its query name", async () => {
    const { listDeliveryLogs } = await import("../delivery-logs-service");
    mockGet.mockResolvedValue(PAGE);

    await listDeliveryLogs({
      channel: "email",
      status: "failed",
      provider: "ses",
      templateCode: "communication.notice-published",
      notificationId: "n1",
      createdFrom: "2026-11-30T19:00:00.000Z",
      createdTo: "2026-12-01T18:59:59.999Z",
      ordering: "-created_at",
      pageSize: 25,
    });

    expect(mockGet).toHaveBeenCalledWith(
      "/delivery-logs",
      expect.objectContaining({
        query: {
          channel: "email",
          status: "failed",
          provider: "ses",
          template_code: "communication.notice-published",
          notification_id: "n1",
          created_at__gte: "2026-11-30T19:00:00.000Z",
          created_at__lte: "2026-12-01T18:59:59.999Z",
          ordering: "-created_at",
          page_size: 25,
        },
      }),
    );
  });

  it("listDeliveryLogs sends no empty filter", async () => {
    const { listDeliveryLogs } = await import("../delivery-logs-service");
    mockGet.mockResolvedValue(PAGE);

    await listDeliveryLogs({ provider: "", templateCode: undefined, pageSize: 25 });

    expect(mockGet).toHaveBeenCalledWith(
      "/delivery-logs",
      expect.objectContaining({ query: { page_size: 25 } }),
    );
  });

  it("fetchDeliveryLog GETs the detail path", async () => {
    const { fetchDeliveryLog } = await import("../delivery-logs-service");
    mockGet.mockResolvedValue({ data: { id: "d1" } });

    await fetchDeliveryLog("d1");

    expect(mockGet).toHaveBeenCalledWith("/delivery-logs/d1");
  });

  it("fetchDeliverySummary sends the filters and group_by, without paging", async () => {
    const { fetchDeliverySummary } = await import("../delivery-logs-service");
    mockGet.mockResolvedValue({ data: [{ group: "failed", count: 2 }] });

    const rows = await fetchDeliverySummary({ channel: "sms", templateCode: "x.y" }, "status");

    expect(rows).toEqual([{ group: "failed", count: 2 }]);
    expect(mockGet).toHaveBeenCalledWith("/delivery-logs:summary", {
      query: { channel: "sms", template_code: "x.y", group_by: "status" },
    });
  });
});

describe("delivery-logs-helper", () => {
  it("toDeliveryFilters maps the URL values and drops unknown or empty ones", async () => {
    const { toDeliveryFilters, dayStartIso } = await import("../delivery-logs-helper");

    expect(
      toDeliveryFilters({
        channel: "sms",
        status: "nonsense",
        provider: "",
        template_code: "x.y",
        notification_id: "",
        from: "2026-12-01",
        to: "",
      }),
    ).toEqual({
      channel: "sms",
      status: undefined,
      provider: undefined,
      templateCode: "x.y",
      notificationId: undefined,
      createdFrom: dayStartIso("2026-12-01"),
      createdTo: undefined,
    });
  });

  it("a day's range runs from its local midnight to its last millisecond", async () => {
    const { dayStartIso, dayEndIso } = await import("../delivery-logs-helper");
    const start = dayStartIso("2026-12-01");
    const end = dayEndIso("2026-12-01");

    expect(start && end && new Date(end).getTime() - new Date(start).getTime()).toBe(
      24 * 60 * 60 * 1000 - 1,
    );
    expect(start && new Date(start).getHours()).toBe(0);
  });
});
