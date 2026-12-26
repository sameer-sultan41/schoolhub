import type { ReactElement } from "react";
import { screen, waitFor } from "@testing-library/react";

import {
  button,
  expectHeldOpen,
  renderScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import type { CertificateDocumentStatus } from "@/services";
import {
  certificateDocument,
  certificateDocumentRow,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import { pick } from "@/test-fixtures/list-screen";

import { BulkPrepareDialog } from "../bulk-prepare-dialog";
import { DocumentActionDialog } from "../document-action-dialog";
import type { DocumentAction } from "../document-actions";
import { PrepareDialog } from "../prepare-dialog";
import { pickClass, stubBulkPrepare, typeValues, type User } from "./bulk-prepare-test-support";
import {
  bulkGenerateDocuments,
  cancelDocument,
  createDocument,
  fetchDocument,
  fetchEligibleApprovers,
  reassignDocument,
  submitDocument,
  updateDocument,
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

const onClose = jest.fn();
const UNANSWERED = new Promise<never>(() => undefined);

const actionDialog = (action: DocumentAction) => (
  <DocumentActionDialog action={action} document={certificateDocumentRow()} onClose={onClose} />
);

async function pickTemplate(user: User) {
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: "Template" })).toBeEnabled();
  });
  await pick(user, "Template", "Good character");
}

interface HeldDialog {
  name: string;
  ui: ReactElement;
  /** Leaves its request without an answer. */
  hold: () => unknown;
  /** The document's own status, when it isn't a draft. */
  status?: CertificateDocumentStatus;
  /** Fills in what the dialog needs and sends it. */
  send: (user: User) => Promise<void>;
}

const DIALOGS: HeldDialog[] = [
  {
    name: "submit",
    ui: actionDialog("submit"),
    hold: () => submitDocument.mockReturnValue(UNANSWERED),
    send: (user) => user.click(button("Submit")),
  },
  {
    name: "cancel",
    ui: actionDialog("cancel"),
    hold: () => cancelDocument.mockReturnValue(UNANSWERED),
    send: (user) => user.click(button("Cancel document")),
  },
  {
    name: "edit",
    ui: actionDialog("edit"),
    hold: () => updateDocument.mockReturnValue(UNANSWERED),
    send: async (user) => {
      await user.click(await screen.findByRole("button", { name: "Save" }));
    },
  },
  {
    name: "reassign",
    ui: actionDialog("reassign"),
    status: "pending_approval",
    hold: () => reassignDocument.mockReturnValue(UNANSWERED),
    send: async (user) => {
      await waitFor(() => {
        expect(screen.getByRole("combobox", { name: "New approver" })).toBeEnabled();
      });
      await pick(user, "New approver", "Omar Farooq");
      await user.click(button("Reassign"));
    },
  },
  {
    name: "prepare",
    ui: <PrepareDialog onClose={onClose} onPrepared={jest.fn()} />,
    hold: () => createDocument.mockReturnValue(UNANSWERED),
    send: async (user) => {
      await pickTemplate(user);
      await user.click(button("Choose a student"));
      await user.click(await screen.findByRole("button", { name: /Ayesha Khan/ }));
      await typeValues(user);
      await user.click(button("Save draft"));
    },
  },
  {
    name: "group preparation",
    ui: <BulkPrepareDialog onClose={onClose} onStarted={jest.fn()} />,
    hold: () => bulkGenerateDocuments.mockReturnValue(UNANSWERED),
    send: async (user) => {
      await pickTemplate(user);
      await pick(user, "Prepare for", "A whole class");
      await pickClass(user);
      await typeValues(user);
      await user.click(button("Prepare drafts"));
    },
  },
];

beforeEach(() => {
  stubBulkPrepare();
  fetchEligibleApprovers.mockResolvedValue([
    { id: "0a2b3c4d-0000-4000-8000-000000000001", name: "Omar Farooq" },
  ]);
});

it.each(DIALOGS)(
  "$name can't be closed before the answer",
  async ({ ui, hold, status = "draft", send }) => {
    hold();
    fetchDocument.mockResolvedValue(certificateDocument({ status }));
    const user = await renderScreen(ui);

    await send(user);

    await expectHeldOpen(user);
    expect(onClose).not.toHaveBeenCalled();
  },
);
