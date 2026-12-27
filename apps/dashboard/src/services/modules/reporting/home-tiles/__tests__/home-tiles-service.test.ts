import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { attendanceReading, attendanceToday } from "./home-tiles-fixtures";

const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      refresh: jest.fn(),
    })),
  };
});

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
});

describe("home-tiles-service", () => {
  it("reads the tiles, and one tile's figures", async () => {
    const { fetchTile, fetchTiles } = await import("../home-tiles-service");
    mockGet.mockResolvedValueOnce({ data: [attendanceToday] });
    mockGet.mockResolvedValueOnce({ data: attendanceReading() });

    expect(await fetchTiles()).toEqual([attendanceToday]);
    expect(await fetchTile("attendance.today")).toEqual(attendanceReading());
    expect(mockGet).toHaveBeenNthCalledWith(1, "/dashboards/home");
    expect(mockGet).toHaveBeenNthCalledWith(2, "/dashboards/home/tiles/attendance.today");
  });
});
