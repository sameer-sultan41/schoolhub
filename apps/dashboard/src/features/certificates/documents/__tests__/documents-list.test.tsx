import { screen, waitFor } from "@testing-library/react";

import {
  asUser,
  fetchCurrentUser,
  renderScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import {
  certificateDocumentRow,
  OTHER_DOCUMENT_ID,
  STAFF_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import { lastArg, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { renderWithClient } from "@/test-utils";

import { DocumentsScreen } from "../documents-screen";
import {
  DOCUMENT_VIEWER,
  DOCUMENTS_URL,
  fetchDocumentPage,
  openDocuments,
  PREPARER,
  stubDocuments,
} from "./documents-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>(
      "../../templates/__tests__/certificates-services-mock",
    )
    .certificatesServicesMock(),
);

const LETTER = certificateDocumentRow({
  id: OTHER_DOCUMENT_ID,
  template_name: "Experience",
  category: "staff_experience_letter",
  subject_type: "staff",
  student_id: null,
  staff_id: STAFF_ID,
  subject_name: "Bilal Ahmed",
  status: "approved",
});
const ROW_MENU = "Actions for Good character for Ayesha Khan";

beforeEach(() => {
  stubDocuments();
});

describe("the list", () => {
  it("shows each document's category, person and status", async () => {
    await openDocuments([certificateDocumentRow(), LETTER]);

    const row = rowOf("Bilal Ahmed");
    expect(row.getByText("Experience letter")).toBeInTheDocument();
    expect(row.getByText("Staff")).toBeInTheDocument();
    expect(row.getByText("Approved")).toBeInTheDocument();
  });

  it("marks a portal request and how many fields the office must fill", async () => {
    await openDocuments([
      certificateDocumentRow({
        requested_in_portal: true,
        missing_fields: ["manual.conduct", "student.father_name"],
      }),
    ]);

    const row = rowOf("Ayesha Khan");
    expect(row.getByText("Requested from portal")).toBeInTheDocument();
    expect(row.getByText("2 fields to fill")).toBeInTheDocument();
  });

  it("shows no marker on a draft with nothing missing, prepared by the office", async () => {
    await openDocuments();

    const row = rowOf("Ayesha Khan");
    expect(row.queryByText("Requested from portal")).not.toBeInTheDocument();
    expect(row.queryByText(/to fill/)).not.toBeInTheDocument();
  });

  it("shows a document about nobody by its template alone", async () => {
    fetchDocumentPage.mockResolvedValue(
      numberedPage([
        certificateDocumentRow({ subject_type: "other", subject_name: "", student_id: null }),
      ]),
    );
    await renderScreen(<DocumentsScreen />);

    expect(await screen.findByRole("button", { name: "Open Good character" })).toBeInTheDocument();
  });

  it("asks for newest first", async () => {
    await openDocuments();

    expect(lastArg(fetchDocumentPage)).toEqual(
      expect.objectContaining({ ordering: "-created_at" }),
    );
  });

  it("filters by status through the tabs, and back to all", async () => {
    const user = await openDocuments();

    await user.click(screen.getByRole("tab", { name: "Waiting for approval" }));
    await waitFor(() => {
      expect(lastArg(fetchDocumentPage)).toEqual(
        expect.objectContaining({ status: "pending_approval" }),
      );
    });
    expect(urlParam("status")).toBe("pending_approval");

    await user.click(screen.getByRole("tab", { name: "All" }));
    await waitFor(() => {
      expect(urlParam("status")).toBeNull();
    });
  });

  it.each([
    ["Category", "Transfer certificate", "category", "category", "transfer_certificate"],
    ["About", "Staff", "subject", "subjectType", "staff"],
  ])("filters by %s and keeps it in the URL", async (label, option, param, queryKey, value) => {
    const user = await openDocuments();

    await pick(user, label, option);

    await waitFor(() => {
      expect(lastArg(fetchDocumentPage)).toEqual(expect.objectContaining({ [queryKey]: value }));
    });
    expect(urlParam(param)).toBe(value);
  });

  it.each([
    ["Requested from portal", true],
    ["Prepared by the office", false],
  ])("filters by source: %s", async (option, requestedInPortal) => {
    const user = await openDocuments();

    await pick(user, "Source", option);

    await waitFor(() => {
      expect(lastArg(fetchDocumentPage)).toEqual(expect.objectContaining({ requestedInPortal }));
    });
  });

  it("says nothing matches a link's filters", async () => {
    stubDocuments(`${DOCUMENTS_URL}?status=issued&source=portal`);
    await openDocuments([]);

    expect(await screen.findByText("Nothing matches these filters")).toBeInTheDocument();
    expect(lastArg(fetchDocumentPage)).toEqual(
      expect.objectContaining({ status: "issued", requestedInPortal: true }),
    );
  });

  it("says there are no documents when the school has none", async () => {
    await openDocuments([]);

    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
  });

  it("says the list couldn't be loaded", async () => {
    fetchDocumentPage.mockRejectedValue(new Error("offline"));
    await renderScreen(<DocumentsScreen />);

    expect(await screen.findByText("The documents couldn't be loaded.")).toBeInTheDocument();
  });
});

describe("a row's actions", () => {
  it.each([
    ["draft", ["Edit", "Submit for approval", "Cancel document"]],
    ["pending_approval", ["Cancel document"]],
    ["approved", ["Cancel document"]],
  ] as const)("on one that is %s are %j", async (status, actions) => {
    const user = await openDocuments([certificateDocumentRow({ status })]);

    await user.click(screen.getByRole("button", { name: ROW_MENU }));

    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(actions);
  });

  it.each(["issued", "rejected", "cancelled"] as const)(
    "are none on one that is %s",
    async (status) => {
      await openDocuments([certificateDocumentRow({ status })]);

      expect(screen.queryByRole("button", { name: ROW_MENU })).not.toBeInTheDocument();
    },
  );

  it("are none, with nothing to tick, for someone who can only view", async () => {
    asUser(DOCUMENT_VIEWER);
    await openDocuments();

    expect(screen.queryByRole("button", { name: ROW_MENU })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("leave out Edit for someone who can't read the template", async () => {
    asUser(["certificates.document.view", "certificates.document.generate"]);
    const user = await openDocuments();

    await user.click(screen.getByRole("button", { name: ROW_MENU }));

    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Submit for approval",
      "Cancel document",
    ]);
  });
});

describe("ticking rows", () => {
  it("offers a tick box on drafts alone and says how many are ticked", async () => {
    const user = await openDocuments([certificateDocumentRow(), LETTER]);

    expect(rowOf("Bilal Ahmed").queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit selected" })).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("checkbox", { name: "Select Good character for Ayesha Khan" }),
    );

    expect(screen.getByText("1 selected, at most 100 at a time")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit selected" })).toBeInTheDocument();
  });
});

describe("the toolbar", () => {
  it("offers to prepare one document or many", async () => {
    asUser(PREPARER);
    await openDocuments();

    expect(screen.getByRole("button", { name: "Prepare document" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Prepare for a group" })).toBeEnabled();
  });

  it.each([
    ["can only view", DOCUMENT_VIEWER],
    [
      "can't read templates",
      ["certificates.document.view", "certificates.document.generate"] as typeof PREPARER,
    ],
  ])("offers neither to someone who %s", async (_label, keys) => {
    asUser(keys);
    await openDocuments();

    expect(screen.queryByRole("button", { name: "Prepare document" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Prepare for a group" })).not.toBeInTheDocument();
  });

  it("keeps both disabled, saying why, when the permissions can't be read", async () => {
    fetchCurrentUser.mockRejectedValue(new Error("offline"));
    renderWithClient(<DocumentsScreen />);

    expect(
      await screen.findByTitle(
        "Your permissions couldn't be loaded. Reload the page to try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Prepare document" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Prepare for a group" })).toBeDisabled();
  });
});
