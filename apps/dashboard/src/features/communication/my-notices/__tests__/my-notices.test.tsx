import { ApiError } from "@schoolhub/api-client";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import { cursorPage } from "@/test-fixtures/list-screen";
import { NOTICE_ID, portalNotice } from "@/test-fixtures/portal";
import { renderWithProviders } from "@/test-utils";

import { MyNoticeDetail } from "../my-notice-detail";
import { MyNotices } from "../my-notices";

// The staff routes only: a call to `listNotices` or `fetchNotice` would throw.
jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (domains: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({ notices: ["listMyNotices", "fetchMyNotice", "acknowledgeNotice"] }),
);

const mockList = Services.notices.listMyNotices as jest.MockedFunction<
  typeof Services.notices.listMyNotices
>;
const mockFetch = Services.notices.fetchMyNotice as jest.MockedFunction<
  typeof Services.notices.fetchMyNotice
>;
const mockAcknowledge = Services.notices.acknowledgeNotice as jest.MockedFunction<
  typeof Services.notices.acknowledgeNotice
>;

describe("MyNotices", () => {
  it("links each received notice to its staff page", async () => {
    mockList.mockResolvedValue(cursorPage([portalNotice()]));

    renderWithProviders(<MyNotices />);

    expect(await screen.findByRole("link", { name: "Sports day" })).toHaveAttribute(
      "href",
      `/communication/my-notices/${NOTICE_ID}`,
    );
    expect(screen.getByText("Acknowledgment needed")).toBeInTheDocument();
  });

  it("does not say the school published nothing when none was sent to the viewer", async () => {
    mockList.mockResolvedValue(cursorPage([]));

    renderWithProviders(<MyNotices />);

    expect(
      await screen.findByText("The published notices sent to you will appear here."),
    ).toBeInTheDocument();
  });
});

describe("MyNoticeDetail", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockAcknowledge.mockReset();
    mockFetch.mockResolvedValue(portalNotice());
  });

  it("acknowledges the notice and drops the button", async () => {
    mockAcknowledge.mockResolvedValue(undefined);
    const user = userEvent.setup();

    renderWithProviders(<MyNoticeDetail noticeId={NOTICE_ID} />);
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));

    expect(await screen.findByText("Acknowledged")).toBeInTheDocument();
    expect(mockAcknowledge).toHaveBeenCalledWith(NOTICE_ID);
    expect(screen.queryByRole("button", { name: "Acknowledge" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to notices" })).toHaveAttribute(
      "href",
      "/communication/my-notices",
    );
  });

  it("keeps the button and says so when the acknowledgement fails", async () => {
    mockAcknowledge.mockRejectedValue(
      new ApiError({ code: "server_error", message: "Boom.", status: 500, url: "/notices/x" }),
    );
    const user = userEvent.setup();

    renderWithProviders(<MyNoticeDetail noticeId={NOTICE_ID} />);
    await user.click(await screen.findByRole("button", { name: "Acknowledge" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Acknowledge" })).toBeEnabled();
  });
});
