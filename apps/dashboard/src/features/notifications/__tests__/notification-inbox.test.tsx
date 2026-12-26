import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";

import { Services } from "@/services";
import { cursorPage } from "@/test-fixtures/list-screen";
import { notificationRecord } from "@/test-fixtures/portal";
import { renderWithClient, renderWithProviders } from "@/test-utils";

import enMessages from "../../../../messages/en.json";
import { NotificationInbox } from "../notification-inbox";
import { inboxListKey, UNREAD_COUNT_KEY } from "../notification-query-keys";

jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (domains: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({
      notifications: [
        "listNotifications",
        "fetchUnreadCount",
        "markNotificationRead",
        "markAllNotificationsRead",
      ],
    }),
);

const mockList = Services.notifications.listNotifications as jest.MockedFunction<
  typeof Services.notifications.listNotifications
>;
const mockMarkRead = Services.notifications.markNotificationRead as jest.MockedFunction<
  typeof Services.notifications.markNotificationRead
>;
const mockMarkAll = Services.notifications.markAllNotificationsRead as jest.MockedFunction<
  typeof Services.notifications.markAllNotificationsRead
>;

const mockUnread = Services.notifications.fetchUnreadCount as jest.MockedFunction<
  typeof Services.notifications.fetchUnreadCount
>;

const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";

/** What the poll does: only the count is read again. Lets the answer reach React. */
async function refetchCount(queryClient: QueryClient) {
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: UNREAD_COUNT_KEY });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("NotificationInbox", () => {
  beforeEach(() => {
    mockList.mockReset();
    mockMarkRead.mockReset();
    mockMarkAll.mockReset();
    mockUnread.mockReset();
    mockUnread.mockResolvedValue({ unread: 0 });
  });

  it("opening a notification marks it read once, and retries after an error", async () => {
    mockList.mockResolvedValue(cursorPage([notificationRecord(FIRST)]));
    mockMarkRead
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue({ read_at: "2026-11-04T10:00:00Z" });
    const user = userEvent.setup();

    renderWithProviders(<NotificationInbox />);
    const row = await screen.findByRole("button", { name: /Invoice issued/ });

    await user.click(row);
    await waitFor(() => {
      expect(mockMarkRead).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText(/couldn't mark that notification read/)).toBeInTheDocument();

    // Close, then open again: the failed call released the id, so it is tried again.
    await user.click(row);
    await user.click(row);
    await waitFor(() => {
      expect(mockMarkRead).toHaveBeenCalledTimes(2);
    });
    expect(mockMarkRead).toHaveBeenLastCalledWith(FIRST);

    // It worked, so opening it yet again does not repeat the call.
    await user.click(row);
    await user.click(row);
    expect(mockMarkRead).toHaveBeenCalledTimes(2);
  });

  it("keeps an opened notification visible under the unread filter after it is marked read", async () => {
    let marked = false;
    // The server drops a read row from the unread filter, so a list refetch would hide it.
    mockList.mockImplementation((query) =>
      Promise.resolve(
        cursorPage(query?.read === false && marked ? [] : [notificationRecord(FIRST)]),
      ),
    );
    mockMarkRead.mockImplementation(() => {
      marked = true;
      return Promise.resolve({ read_at: "2026-11-04T10:00:00Z" });
    });
    const user = userEvent.setup();

    renderWithProviders(<NotificationInbox />);
    await screen.findByRole("button", { name: /Invoice issued/ });
    await user.click(screen.getByRole("combobox", { name: "Show" }));
    await user.click(await screen.findByRole("option", { name: "Unread" }));
    await waitFor(() => {
      expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ read: false }));
    });

    const row = await screen.findByRole("button", { name: /Invoice issued/ });
    await user.click(row);

    // The cached row takes the answered read_at: its Unread flag goes, and the row stays.
    await waitFor(() => {
      expect(within(row).queryByText("Unread")).not.toBeInTheDocument();
    });
    expect(mockMarkRead).toHaveBeenCalledWith(FIRST);
    expect(screen.getByText(/Invoice INV-0001/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Invoice issued/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("shows a category whose label the messages lack as humanised text, not a message key", async () => {
    // The messages without the "library" category label: what the screen meets when the server
    // sends a value before the dashboard's messages name it.
    const { notifications } = enMessages;
    const messages = {
      ...enMessages,
      notifications: {
        ...notifications,
        categories: Object.fromEntries(
          Object.entries(notifications.categories).filter(([key]) => key !== "library"),
        ),
      },
    };
    mockList.mockResolvedValue(cursorPage([notificationRecord(FIRST, { category: "library" })]));

    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider client={new QueryClient()}>
          <NotificationInbox />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText("Library")).toBeInTheDocument();
    expect(screen.queryByText(/categories\.library/)).not.toBeInTheDocument();
  });

  it("does not mark an already-read notification", async () => {
    mockList.mockResolvedValue(
      cursorPage([notificationRecord(FIRST, { read_at: "2026-11-03T10:00:00Z" })]),
    );
    const user = userEvent.setup();

    renderWithProviders(<NotificationInbox />);
    await user.click(await screen.findByRole("button", { name: /Invoice issued/ }));

    expect(screen.getByText(/Invoice INV-0001/)).toBeInTheDocument();
    expect(mockMarkRead).not.toHaveBeenCalled();
  });

  it("mark all read sends the newest on-screen timestamp as before", async () => {
    mockList.mockResolvedValue(
      cursorPage([
        notificationRecord(FIRST, { created_at: "2026-11-03T09:00:00Z" }),
        notificationRecord(SECOND, { created_at: "2026-11-04T10:30:00Z", title: "Newer" }),
      ]),
    );
    mockMarkAll.mockResolvedValue({ marked: 2 });
    const user = userEvent.setup();

    renderWithProviders(<NotificationInbox />);
    await screen.findByRole("button", { name: /Newer/ });
    await user.click(screen.getByRole("button", { name: "Mark all read" }));

    await waitFor(() => {
      expect(mockMarkAll).toHaveBeenCalledWith("2026-11-04T10:30:00Z");
    });
  });

  it("disables Mark all read when nothing on screen is unread", async () => {
    mockList.mockResolvedValue(
      cursorPage([notificationRecord(FIRST, { read_at: "2026-11-04T10:00:00Z" })]),
    );

    renderWithProviders(<NotificationInbox />);

    await screen.findByRole("button", { name: /Invoice issued/ });
    expect(screen.getByRole("button", { name: "Mark all read" })).toBeDisabled();
  });

  it("filters by read state", async () => {
    mockList.mockResolvedValue(cursorPage([notificationRecord(FIRST)]));
    const user = userEvent.setup();

    renderWithProviders(<NotificationInbox />);
    await screen.findByRole("button", { name: /Invoice issued/ });
    await user.click(screen.getByRole("combobox", { name: "Show" }));
    await user.click(await screen.findByRole("option", { name: "Unread" }));

    await waitFor(() => {
      expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ read: false }));
    });
  });

  it("shows a notification that arrives while the inbox is open", async () => {
    mockList.mockResolvedValue(cursorPage([]));
    const { queryClient } = renderWithClient(<NotificationInbox />);
    await screen.findByText("No notifications");
    await waitFor(() => {
      expect(queryClient.getQueryData(UNREAD_COUNT_KEY)).toEqual({ unread: 0 });
    });

    mockList.mockResolvedValue(cursorPage([notificationRecord(FIRST)]));
    mockUnread.mockResolvedValue({ unread: 1 });
    await refetchCount(queryClient);

    expect(await screen.findByRole("button", { name: /Invoice issued/ })).toBeInTheDocument();
  });

  it("shows a notification that arrived just before the viewer read another", async () => {
    mockList.mockResolvedValue(cursorPage([notificationRecord(FIRST)]));
    mockUnread.mockResolvedValue({ unread: 1 });
    const { queryClient } = renderWithClient(<NotificationInbox />);
    const row = await screen.findByRole("button", { name: /Invoice issued/ });
    await waitFor(() => {
      expect(queryClient.isFetching()).toBe(0);
    });

    // One arrives and one is read, so the count stays at 1.
    const readAt = "2026-11-04T10:00:00Z";
    mockMarkRead.mockResolvedValue({ read_at: readAt });
    mockList.mockResolvedValue(
      cursorPage([
        notificationRecord(SECOND, { title: "Newer" }),
        notificationRecord(FIRST, { read_at: readAt }),
      ]),
    );
    await userEvent.setup().click(row);

    expect(await screen.findByRole("button", { name: /Newer/ })).toBeInTheDocument();
  });

  it("keeps an open unread row when another arrives, and shows the new one once it is closed", async () => {
    let unreadRows = [notificationRecord(FIRST)];
    mockList.mockImplementation(() => Promise.resolve(cursorPage(unreadRows)));
    mockUnread.mockResolvedValue({ unread: 1 });
    mockMarkRead.mockImplementation(() => {
      unreadRows = [];
      mockUnread.mockResolvedValue({ unread: 0 });
      return Promise.resolve({ read_at: "2026-11-04T10:00:00Z" });
    });
    const user = userEvent.setup();
    const { queryClient } = renderWithClient(<NotificationInbox />);
    await screen.findByRole("button", { name: /Invoice issued/ });
    await user.click(screen.getByRole("combobox", { name: "Show" }));
    await user.click(await screen.findByRole("option", { name: "Unread" }));
    const row = await screen.findByRole("button", { name: /Invoice issued/ });
    await user.click(row);
    await waitFor(() => {
      expect(queryClient.getQueryData(UNREAD_COUNT_KEY)).toEqual({ unread: 0 });
    });

    unreadRows = [notificationRecord(SECOND, { title: "Newer" })];
    mockUnread.mockResolvedValue({ unread: 1 });
    await refetchCount(queryClient);
    expect(screen.getByText(/Invoice INV-0001/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Newer/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Invoice issued/ }));
    expect(await screen.findByRole("button", { name: /Newer/ })).toBeInTheDocument();
  });

  it("re-reads a list and count that are already cached when it opens", async () => {
    mockList.mockResolvedValue(cursorPage([notificationRecord(FIRST)]));
    mockUnread.mockResolvedValue({ unread: 1 });
    const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    queryClient.setQueryData(inboxListKey({ filter: "", cursor: undefined }), cursorPage([]));
    queryClient.setQueryData(UNREAD_COUNT_KEY, { unread: 1 });

    render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <QueryClientProvider client={queryClient}>
          <NotificationInbox />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );

    expect(await screen.findByRole("button", { name: /Invoice issued/ })).toBeInTheDocument();
    expect(mockUnread).toHaveBeenCalledTimes(1);
  });
});
