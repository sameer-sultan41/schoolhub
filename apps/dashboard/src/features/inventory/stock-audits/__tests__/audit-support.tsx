import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PermissionKey } from "@schoolhub/types";

import { KEEPER, stubStockReads } from "@/features/inventory/__tests__/stock-support";
import {
  Services,
  type InventoryStockAuditItemRecord,
  type InventoryStockAuditRecord,
} from "@/services";
import {
  AUDIT_ID,
  auditItem,
  auditRecord,
  countedItem,
} from "@/services/modules/inventory/stock-audits/__tests__/stock-audits-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders } from "@/test-utils";

import { AuditPage } from "../audit-page";

/** What the count page's tests share. Each test file mocks `@/services` itself. */

export type User = ReturnType<typeof userEvent.setup>;

interface Sheet {
  permissions?: PermissionKey[];
  audit?: InventoryStockAuditRecord;
  items?: InventoryStockAuditItemRecord[];
  isTruncated?: boolean;
}

let stored: InventoryStockAuditItemRecord[] = [];

/** Stores a count on the server only: a sheet already open shows it from its next read. */
export function storeCount(itemId: string, counted: string | null) {
  stored = stored.map((item) =>
    item.stock_item_id === itemId ? { ...item, counted_quantity: counted } : item,
  );
}

/** Opens the page over a server where a stored count is in the next read of the sheet. */
export async function renderSheet({
  permissions = KEEPER,
  audit = auditRecord(),
  items = [countedItem(), auditItem()],
  isTruncated = false,
}: Sheet = {}): Promise<User> {
  const audits = jest.mocked(Services.inventoryStockAudits);
  stubStockReads(permissions);
  stored = items;
  audits.fetchAudit.mockResolvedValue(audit);
  audits.fetchAuditItems.mockImplementation(() => Promise.resolve({ items: stored, isTruncated }));
  audits.saveCounts.mockImplementation((_id, lines) => {
    for (const line of lines) storeCount(line.stock_item_id, line.counted_quantity);
    return Promise.resolve(audit);
  });
  renderWithProviders(
    <>
      <AuditPage auditId={AUDIT_ID} />
      <a href="/help?page=2">Elsewhere</a>
      <UserLoaded />
    </>,
  );
  await screen.findByText(USER_LOADED);
  await screen.findByRole("list", { name: "Items to count" });
  return userEvent.setup();
}

export const count = (name: string | RegExp) => screen.getByRole("textbox", { name });
export const button = (name: string) => screen.getByRole("button", { name });
export const press = async (user: User, name: string) => {
  await user.click(await screen.findByRole("button", { name }));
};
