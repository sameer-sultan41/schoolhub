import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";

import { UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders } from "@/test-utils";

/** Renders a section beside `UserLoaded`, so a test of an absent action can wait for the user. */
export function renderSection(section: ReactElement) {
  renderWithProviders(
    <>
      {section}
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}
