import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { CancelInvoiceDialog } from "@/features/fees/invoices/detail/cancel-invoice-dialog";
import { queryKeys } from "@/lib/query-client";
import { FEE_INVOICES_QUERY_MODULE } from "@/services/modules/fee-invoices/fee-invoices-constant";
import { FINES_QUERY_MODULE } from "@/services/modules/fines/fines-constant";
import { STUDENT_CHARGES_QUERY_MODULE } from "@/services/modules/student-charges/student-charges-constant";
import { TRANSPORT_REPORTS_QUERY_MODULE } from "@/services/modules/transport/reports/transport-reports-constant";
import { renderWithClient } from "@/test-utils";
import { cancelFeeInvoice, invoiceRecord, stubFeesServices } from "./fees-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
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

const BILLED_MODULES = [
  STUDENT_CHARGES_QUERY_MODULE,
  FINES_QUERY_MODULE,
  TRANSPORT_REPORTS_QUERY_MODULE,
];

it("a cancelled invoice reloads the invoices, and the charges, fines and reports it changed", async () => {
  stubFeesServices("/fees/invoices");
  cancelFeeInvoice.mockResolvedValue(invoiceRecord({ status: "canceled" }));
  const { queryClient } = renderWithClient(
    <CancelInvoiceDialog open onOpenChange={jest.fn()} invoice={invoiceRecord()} />,
  );
  const spy = jest.spyOn(queryClient, "invalidateQueries");
  const user = userEvent.setup();
  const dialog = await screen.findByRole("dialog");

  await user.type(within(dialog).getByLabelText("Reason"), "Raised in error");
  await user.click(within(dialog).getByRole("button", { name: "Cancel invoice" }));

  await waitFor(() => {
    expect(spy).toHaveBeenCalledWith({ queryKey: queryKeys.module(FEE_INVOICES_QUERY_MODULE) });
  });
  for (const name of BILLED_MODULES) {
    expect(spy).toHaveBeenCalledWith({ queryKey: queryKeys.module(name) });
  }
});
