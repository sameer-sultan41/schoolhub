import { screen } from "@testing-library/react";

import { assetRecord } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { renderWithProviders } from "@/test-utils";

import { AssetSelectionBar } from "../asset-selection-bar";

jest.mock("@/services", () =>
  jest
    .requireActual<{ inventoryServicesMock: () => unknown }>(
      "@/features/inventory/__tests__/inventory-services-mock",
    )
    .inventoryServicesMock(),
);

const ASSIGN_LIMIT = "Up to 100 assets can be assigned at once.";
const LABELS_LIMIT = "Up to 500 labels can be printed at once.";

function renderBar(count: number) {
  renderWithProviders(
    <AssetSelectionBar
      selected={Array.from({ length: count }, (_, index) => assetRecord({ id: `asset-${index}` }))}
      canAssign
      canPrint
      onAssign={jest.fn()}
      onClear={jest.fn()}
    />,
  );
  return {
    assign: screen.getByRole<HTMLButtonElement>("button", { name: `Assign (${count})` }),
    print: screen.getByRole<HTMLButtonElement>("button", { name: `Print labels (${count})` }),
  };
}

describe("asset selection bar", () => {
  // The API takes 100 assets in a bulk assignment and 500 in a label sheet.
  it.each([
    [100, true, true, []],
    [101, false, true, [ASSIGN_LIMIT]],
    [500, false, true, [ASSIGN_LIMIT]],
    [501, false, false, [ASSIGN_LIMIT, LABELS_LIMIT]],
  ])("with %d assets, can assign: %s, can print: %s", (count, canAssign, canPrint, limits) => {
    const { assign, print } = renderBar(count);

    expect(!assign.disabled).toBe(canAssign);
    expect(!print.disabled).toBe(canPrint);
    const shown = [ASSIGN_LIMIT, LABELS_LIMIT].filter((text) => screen.queryByText(text) !== null);
    expect(shown).toEqual(limits);
  });
});
