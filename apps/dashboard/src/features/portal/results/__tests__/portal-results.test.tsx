import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { downloadFile } from "@/lib/helpers";
import type * as HelpersModule from "@/lib/helpers";
import { Services } from "@/services";
import { AYESHA_ID, portalDashboard, portalReportCard, portalResult } from "@/test-fixtures/portal";
import { buildUser, renderWithProviders } from "@/test-utils";

import { PortalResults } from "../portal-results";

const mockUseParams = jest.fn();

jest.mock("next/navigation", () => ({
  useParams: () => mockUseParams() as unknown,
}));

jest.mock("@/services", () => ({
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    parentPortal: { fetchPortalDashboard: jest.fn() },
    results: { listResults: jest.fn() },
    admitCards: { fetchCurrentAdmitCardsPage: jest.fn(), fetchAdmitCardDownloadUrl: jest.fn() },
    reportCards: { fetchReportCardsPage: jest.fn(), fetchReportCardDownloadUrl: jest.fn() },
  },
}));

jest.mock("@/lib/helpers", () => ({
  ...jest.requireActual<typeof HelpersModule>("@/lib/helpers"),
  downloadFile: jest.fn(),
}));

const mockFetchDashboard = Services.parentPortal.fetchPortalDashboard as jest.MockedFunction<
  typeof Services.parentPortal.fetchPortalDashboard
>;

const mockListResults = Services.results.listResults as jest.MockedFunction<
  typeof Services.results.listResults
>;

const mockFetchAdmitCards = Services.admitCards.fetchCurrentAdmitCardsPage as jest.MockedFunction<
  typeof Services.admitCards.fetchCurrentAdmitCardsPage
>;

const mockUser = jest.mocked(Services.auth.fetchCurrentUser);
const mockFetchReportCards = jest.mocked(Services.reportCards.fetchReportCardsPage);
const mockReportCardUrl = jest.mocked(Services.reportCards.fetchReportCardDownloadUrl);
const mockDownloadFile = jest.mocked(downloadFile);

const DOWNLOAD_MID_TERM = "Download report card for Mid-term";
const FINALS_EXAM_ID = "55555555-5555-4555-8555-000000000002";

describe("PortalResults", () => {
  beforeEach(() => {
    mockListResults.mockReset();
    mockFetchReportCards.mockReset().mockResolvedValue({ items: [] });
    mockReportCardUrl.mockReset();
    mockDownloadFile.mockReset();
    mockUser.mockResolvedValue(buildUser(["exams.result.view", "exams.report-card.view"]));
    mockFetchAdmitCards.mockResolvedValue({ items: [] });
    mockUseParams.mockReturnValue({ studentId: AYESHA_ID });
    mockFetchDashboard.mockResolvedValue(portalDashboard());
  });

  it("a student id that is not one of the viewer's children is not found, and never fetched", async () => {
    mockUseParams.mockReturnValue({ studentId: "99999999-9999-4999-8999-999999999999" });

    renderWithProviders(<PortalResults />);

    expect(await screen.findByText("Child not found")).toBeInTheDocument();
    expect(mockListResults).not.toHaveBeenCalled();
  });

  it("results lists only what the API returns", async () => {
    mockListResults.mockResolvedValue({
      items: [
        portalResult(),
        portalResult({
          id: "66666666-6666-4666-8666-000000000002",
          exam_name: "Finals",
          term_name: null,
          percentage: "40.00",
          grade: "F",
          outcome: "fail",
          rank_in_section: null,
          published_at: "2026-06-20T09:00:00Z",
        }),
      ],
    });

    renderWithProviders(<PortalResults />);

    expect(await screen.findAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("Mid-term")).toBeInTheDocument();
    expect(screen.getByText("Finals")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Term 1" })).toBeInTheDocument();
    expect(screen.getByText("81.5%")).toBeInTheDocument();
    expect(screen.getByText("40%")).toBeInTheDocument();
    expect(screen.getByText("Pass")).toBeInTheDocument();
    expect(screen.getByText("Fail")).toBeInTheDocument();
    expect(mockListResults).toHaveBeenCalledWith(expect.objectContaining({ studentId: AYESHA_ID }));
  });

  it("says so when no result is published", async () => {
    mockListResults.mockResolvedValue({ items: [] });

    renderWithProviders(<PortalResults />);

    expect(await screen.findByText("No results published")).toBeInTheDocument();
  });

  it("offers a retry when the results fail to load", async () => {
    mockListResults.mockRejectedValue(new Error("boom"));

    renderWithProviders(<PortalResults />);

    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  describe("report cards", () => {
    beforeEach(() => {
      mockListResults.mockResolvedValue({
        items: [
          portalResult(),
          portalResult({ id: "finals", exam_id: FINALS_EXAM_ID, exam_name: "Finals" }),
        ],
      });
    });

    it("downloads the card of the result it belongs to", async () => {
      const card = portalReportCard({ version: 2 });
      mockFetchReportCards.mockResolvedValue({ items: [card] });
      mockReportCardUrl.mockResolvedValue("https://files.test/card.pdf");
      const user = userEvent.setup();
      renderWithProviders(<PortalResults />);

      const button = await screen.findByRole("button", { name: DOWNLOAD_MID_TERM });
      const midTerm = screen
        .getAllByRole("listitem")
        .find((item) => within(item).queryByText("Mid-term"));
      expect(midTerm).toContainElement(button);
      expect(screen.getAllByRole("button", { name: /report card/ })).toHaveLength(1);
      await user.click(button);

      await waitFor(() => {
        expect(mockDownloadFile).toHaveBeenCalledWith(
          "https://files.test/card.pdf",
          "report-card-ADM-001-v2.pdf",
        );
      });
      expect(mockReportCardUrl).toHaveBeenCalledWith(card.id);
      expect(mockFetchReportCards).toHaveBeenCalledWith(
        expect.objectContaining({ studentId: AYESHA_ID }),
      );
    });

    it("offers no download for a card without a PDF", async () => {
      mockFetchReportCards.mockResolvedValue({
        items: [
          portalReportCard({ file_id: null }),
          portalReportCard({ id: "finals-card", exam_id: FINALS_EXAM_ID }),
        ],
      });
      renderWithProviders(<PortalResults />);

      await screen.findByRole("button", { name: "Download report card for Finals" });
      expect(screen.queryByRole("button", { name: DOWNLOAD_MID_TERM })).not.toBeInTheDocument();
    });

    it("says a download failed, and the next try uses the version published since", async () => {
      mockFetchReportCards
        .mockResolvedValueOnce({ items: [portalReportCard()] })
        .mockResolvedValue({ items: [portalReportCard({ id: "version-2", version: 2 })] });
      mockReportCardUrl
        .mockRejectedValueOnce(new Error("404"))
        .mockResolvedValue("https://files.test/v2.pdf");
      const user = userEvent.setup();
      renderWithProviders(<PortalResults />);

      await user.click(await screen.findByRole("button", { name: DOWNLOAD_MID_TERM }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "We couldn't download the report card. Please try again.",
      );
      await waitFor(() => {
        expect(mockFetchReportCards).toHaveBeenCalledTimes(2);
      });
      await user.click(await screen.findByRole("button", { name: DOWNLOAD_MID_TERM }));
      await waitFor(() => {
        expect(mockReportCardUrl).toHaveBeenLastCalledWith("version-2");
      });
    });

    it("keeps the results when the cards fail to load, and offers a retry", async () => {
      mockFetchReportCards
        .mockRejectedValueOnce(new Error("boom"))
        .mockResolvedValue({ items: [portalReportCard()] });
      const user = userEvent.setup();
      renderWithProviders(<PortalResults />);

      expect(await screen.findByText("We couldn't check for report cards.")).toBeInTheDocument();
      expect(screen.getByText("Mid-term")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Try again" }));

      expect(await screen.findByRole("button", { name: DOWNLOAD_MID_TERM })).toBeInTheDocument();
      expect(screen.queryByText("We couldn't check for report cards.")).not.toBeInTheDocument();
    });

    it("asks for no card without the key", async () => {
      mockUser.mockResolvedValue(buildUser(["exams.result.view"]));
      renderWithProviders(<PortalResults />);

      expect(await screen.findByText("Mid-term")).toBeInTheDocument();
      await waitFor(() => {
        expect(mockUser).toHaveBeenCalled();
      });
      expect(mockFetchReportCards).not.toHaveBeenCalled();
    });
  });
});
