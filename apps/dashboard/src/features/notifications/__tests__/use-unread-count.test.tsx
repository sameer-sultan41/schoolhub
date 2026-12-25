import { focusManager } from "@tanstack/react-query";
import { act } from "@testing-library/react";

import { DEFAULT_QUERY_STALE_TIME_MS, UNREAD_COUNT_POLL_MS } from "@/lib/constants";
import { Services } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { renderHookWithClient } from "@/test-utils";

import { useUnreadCount } from "../use-unread-count";

jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (domains: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({ notifications: ["fetchUnreadCount"] }),
);

const fetchUnreadCount = mocked(Services.notifications.fetchUnreadCount);

const advance = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

describe("useUnreadCount", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    fetchUnreadCount.mockReset();
    fetchUnreadCount.mockResolvedValue({ unread: 1 });
  });

  afterEach(() => {
    focusManager.setFocused(undefined);
    jest.useRealTimers();
  });

  it("reads the count again every poll interval while the tab is visible", async () => {
    renderHookWithClient(() => useUnreadCount());
    await advance(0);
    expect(fetchUnreadCount).toHaveBeenCalledTimes(1);

    await advance(UNREAD_COUNT_POLL_MS);
    expect(fetchUnreadCount).toHaveBeenCalledTimes(2);
  });

  it("reads the count again when the viewer returns to the tab", async () => {
    renderHookWithClient(() => useUnreadCount());
    await advance(0);
    act(() => {
      focusManager.setFocused(false);
    });
    await advance(DEFAULT_QUERY_STALE_TIME_MS + 1);
    expect(fetchUnreadCount).toHaveBeenCalledTimes(1);

    act(() => {
      focusManager.setFocused(true);
    });
    await advance(0);
    expect(fetchUnreadCount).toHaveBeenCalledTimes(2);
  });
});
