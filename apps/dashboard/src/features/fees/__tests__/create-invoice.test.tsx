import type * as ReactModule from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { InvoicesHome } from "@/features/fees/invoices/invoices-home";
import { queryKeys } from "@/lib/query-client";
import { FEE_INVOICES_QUERY_MODULE } from "@/services/modules/fee-invoices/fee-invoices-constant";
import { FINANCE_REPORTS_QUERY_MODULE } from "@/services/modules/finance-reports/finance-reports-constant";
import { heldReply } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithClient, renderWithProviders } from "@/test-utils";
import {
  asUser,
  createFeeInvoice,
  fetchFeeHeadOptions,
  HEAD_ID,
  headRecord,
  invoiceRecord,
  INVOICING_PERMISSIONS,
  ruleViolation,
  SESSION_ID,
  STUDENT_ID,
  stubFeesServices,
} from "./fees-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ feesServicesMock: () => unknown }>("./fees-services-mock")
    .feesServicesMock(),
);

// A stand-in that picks one student keeps this file on the form.
jest.mock("@/components/student-picker", () => {
  const react = jest.requireActual<typeof ReactModule>("react");
  return {
    StudentPicker: ({ onChange }: { onChange: (value: { id: string; name: string }) => void }) =>
      react.createElement(
        "button",
        {
          type: "button",
          onClick: () => {
            onChange({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", name: "Ayesha Khan" });
          },
        },
        "Choose a student",
      ),
  };
});

const NEW_INVOICE = { name: "New invoice" } as const;
const ISSUE = { name: "Issue invoice" } as const;
const TITLE = "New invoice for one student";

async function openDialog() {
  const { queryClient } = renderWithClient(
    <>
      <UserLoaded />
      <InvoicesHome />
    </>,
  );
  await screen.findByText(USER_LOADED);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", NEW_INVOICE));
  const dialog = await screen.findByRole("dialog", { name: TITLE });
  return { user, dialog, invalidated: jest.spyOn(queryClient, "invalidateQueries") };
}

type User = Awaited<ReturnType<typeof openDialog>>["user"];

async function fillLine(user: User, number: number, description: string, amount: string) {
  const line = await screen.findByRole("group", { name: `Line ${String(number)}` });
  await user.click(within(line).getByRole("combobox", { name: "Fee head" }));
  await user.click(await screen.findByRole("option", { name: "LIB Library fee" }));
  await user.type(within(line).getByLabelText("Description"), description);
  await user.type(within(line).getByLabelText("Amount"), amount);
  return line;
}

async function fillHeader(user: User, dialog: HTMLElement) {
  await user.click(within(dialog).getByRole("button", { name: "Choose a student" }));
  await waitFor(() => {
    expect(within(dialog).getByRole("combobox", { name: "Academic session" })).toHaveTextContent(
      "2026-27",
    );
  });
  await user.type(within(dialog).getByLabelText("What it is for"), "Museum trip");
  await user.type(within(dialog).getByLabelText("Due date"), "2026-11-10");
}

describe("new invoice for one student", () => {
  beforeEach(() => {
    stubFeesServices("/fees/invoices");
    asUser(...INVOICING_PERMISSIONS, "students.student.view");
    createFeeInvoice.mockResolvedValue(invoiceRecord({ invoice_no: "INV-2026-0099" }));
  });

  it.each([
    "students.student.view",
    "school.academic-session.view",
    "fees.fee-structure.view",
    "fees.invoice.create",
  ] as const)("is not offered without %s", async (missing) => {
    asUser(
      ...[...INVOICING_PERMISSIONS, "students.student.view" as const].filter(
        (key) => key !== missing,
      ),
    );
    renderWithProviders(
      <>
        <UserLoaded />
        <InvoicesHome />
      </>,
    );
    await screen.findByText(USER_LOADED);
    await screen.findByText("INV-2026-0001");

    expect(screen.queryByRole("button", NEW_INVOICE)).not.toBeInTheDocument();
  });

  it("issues the lines typed, shows their total, and reloads what they change", async () => {
    const { user, dialog, invalidated } = await openDialog();
    await fillHeader(user, dialog);
    await fillLine(user, 1, "Museum entry", "500.00");
    await user.click(within(dialog).getByRole("button", { name: "Add line" }));
    await fillLine(user, 2, "Bus", "250.5");
    expect(within(dialog).getByText("Total 750.50")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", ISSUE));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(createFeeInvoice).toHaveBeenCalledWith(
      {
        studentId: STUDENT_ID,
        academicSessionId: SESSION_ID,
        title: "Museum trip",
        dueDate: "2026-11-10",
        lines: [
          { feeHeadId: HEAD_ID, description: "Museum entry", amount: "500.00" },
          { feeHeadId: HEAD_ID, description: "Bus", amount: "250.5" },
        ],
      },
      expect.stringMatching(/\S+/),
    );
    expect(toast.success).toHaveBeenCalledWith("Invoice INV-2026-0099 issued.");
    for (const name of [FEE_INVOICES_QUERY_MODULE, FINANCE_REPORTS_QUERY_MODULE]) {
      expect(invalidated).toHaveBeenCalledWith({ queryKey: queryKeys.module(name) });
    }
  });

  it("sends one request for two clicks, and stays open until it is answered", async () => {
    const reply = heldReply(invoiceRecord());
    createFeeInvoice.mockReturnValue(reply.pending);
    const { user, dialog } = await openDialog();
    await fillHeader(user, dialog);
    await fillLine(user, 1, "Museum entry", "500.00");

    await user.dblClick(within(dialog).getByRole("button", ISSUE));
    await waitFor(() => {
      expect(createFeeInvoice).toHaveBeenCalled();
    });
    await user.keyboard("{Escape}");

    expect(screen.getByRole("dialog", { name: TITLE })).toBeInTheDocument();
    expect(createFeeInvoice).toHaveBeenCalledTimes(1);
    reply.finish();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("reloads the list after a failure, whose invoice may exist", async () => {
    createFeeInvoice.mockRejectedValue(new Error("connection lost"));
    const { user, dialog, invalidated } = await openDialog();
    await fillHeader(user, dialog);
    await fillLine(user, 1, "Museum entry", "500.00");

    await user.click(within(dialog).getByRole("button", ISSUE));

    await waitFor(() => {
      expect(invalidated).toHaveBeenCalledWith({
        queryKey: queryKeys.module(FEE_INVOICES_QUERY_MODULE),
      });
    });
    expect(dialog).toBeInTheDocument();
  });

  it("holds Issue back while the fee heads load", async () => {
    const reply = heldReply([headRecord()]);
    fetchFeeHeadOptions.mockReturnValue(reply.pending);
    const { dialog } = await openDialog();

    expect(within(dialog).getByRole("button", ISSUE)).toBeDisabled();
    reply.finish();
    await waitFor(() => {
      expect(within(dialog).getByRole("button", ISSUE)).toBeEnabled();
    });
  });

  it("shows a refusal under the line it names, and sends a new key after an edit", async () => {
    const issue = "Library fee is inactive.";
    createFeeInvoice.mockRejectedValue(ruleViolation("lines[1].fee_head", issue));
    const { user, dialog } = await openDialog();
    await fillHeader(user, dialog);
    const first = await fillLine(user, 1, "Museum entry", "500.00");
    await user.click(within(dialog).getByRole("button", { name: "Add line" }));
    const second = await fillLine(user, 2, "Bus", "250.00");

    await user.click(within(dialog).getByRole("button", ISSUE));

    expect(await within(second).findByText(issue)).toBeInTheDocument();
    expect(within(first).queryByText(issue)).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", ISSUE));
    await waitFor(() => {
      expect(createFeeInvoice).toHaveBeenCalledTimes(2);
    });
    await user.click(within(dialog).getByRole("button", { name: "Remove line 2" }));
    await user.click(within(dialog).getByRole("button", ISSUE));
    await waitFor(() => {
      expect(createFeeInvoice).toHaveBeenCalledTimes(3);
    });
    const [sent, retried, edited] = createFeeInvoice.mock.calls.map(([, key]) => key);
    expect(retried).toBe(sent);
    expect(edited).not.toBe(sent);
  });

  it("shows a title already used under the title", async () => {
    const issue = "This student already has an invoice with this title. Use another title.";
    createFeeInvoice.mockRejectedValue(ruleViolation("title", issue));
    const { user, dialog } = await openDialog();
    await fillHeader(user, dialog);
    await fillLine(user, 1, "Museum entry", "500.00");

    await user.click(within(dialog).getByRole("button", ISSUE));

    await waitFor(() => {
      expect(within(dialog).getByLabelText("What it is for")).toHaveAccessibleDescription(
        expect.stringContaining(issue),
      );
    });
  });

  it("refuses an amount of zero before asking the server", async () => {
    const { user, dialog } = await openDialog();
    await fillHeader(user, dialog);
    const line = await fillLine(user, 1, "Museum entry", "0.00");

    await user.click(within(dialog).getByRole("button", ISSUE));

    expect(
      await within(line).findByText("Write an amount above zero, like 1250.00."),
    ).toBeInTheDocument();
    expect(createFeeInvoice).not.toHaveBeenCalled();
  });

  it("offers only active fee heads that are not for fines", async () => {
    fetchFeeHeadOptions.mockResolvedValue([
      headRecord(),
      headRecord({ id: "h2", code: "OLD", name: "Old fee", is_active: false }),
      headRecord({ id: "h3", code: "FIN", name: "Late fine", category: "fine" }),
    ]);
    const { user } = await openDialog();

    const line = await screen.findByRole("group", { name: "Line 1" });
    await user.click(within(line).getByRole("combobox", { name: "Fee head" }));

    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "LIB Library fee",
    ]);
  });

  it.each([
    ["none can be used", () => Promise.resolve([]), /There is no active fee head/],
    ["they cannot be loaded", () => Promise.reject(new Error("offline")), /could not be loaded/],
  ])("holds Issue back when %s", async (_name, answer, message) => {
    fetchFeeHeadOptions.mockImplementation(answer);
    const { dialog } = await openDialog();

    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", ISSUE)).toBeDisabled();
  });
});
