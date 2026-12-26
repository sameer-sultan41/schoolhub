import { screen, waitFor } from "@testing-library/react";

import { Services } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { buildUser, renderWithProviders } from "@/test-utils";

import { NotificationBell } from "../notification-bell";

jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (domains: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({ auth: ["fetchCurrentUser"], notifications: ["fetchUnreadCount"] }),
);

const fetchCurrentUser = mocked(Services.auth.fetchCurrentUser);
const fetchUnreadCount = mocked(Services.notifications.fetchUnreadCount);

describe("NotificationBell", () => {
  beforeEach(() => {
    fetchCurrentUser.mockReset();
    fetchUnreadCount.mockReset();
    fetchCurrentUser.mockResolvedValue(buildUser(["platform.notification.view"]));
  });

  it("links to the inbox and shows the server's unread count", async () => {
    fetchUnreadCount.mockResolvedValue({ unread: 3 });
    renderWithProviders(<NotificationBell />);

    const bell = await screen.findByRole("link", { name: "Notifications, 3 unread" });
    expect(bell).toHaveAttribute("href", "/notifications");
    expect(bell).toHaveTextContent("3");
  });

  it("caps the badge at 99+ and keeps the exact count in the name", async () => {
    fetchUnreadCount.mockResolvedValue({ unread: 120 });
    renderWithProviders(<NotificationBell />);

    const bell = await screen.findByRole("link", { name: "Notifications, 120 unread" });
    expect(bell).toHaveTextContent("99+");
  });

  it("shows no badge when everything is read", async () => {
    fetchUnreadCount.mockResolvedValue({ unread: 0 });
    renderWithProviders(<NotificationBell />);

    const bell = await screen.findByRole("link", { name: "Notifications" });
    await waitFor(() => {
      expect(fetchUnreadCount).toHaveBeenCalled();
    });
    expect(bell.textContent).toBe("");
  });

  it("asks for nothing and shows nothing without the inbox key", async () => {
    fetchCurrentUser.mockResolvedValue(buildUser(["students.student.view"]));
    renderWithProviders(
      <>
        <UserLoaded />
        <NotificationBell />
      </>,
    );

    await screen.findByText(USER_LOADED);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(fetchUnreadCount).not.toHaveBeenCalled();
  });
});
