import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

import { Services } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";

import { AudienceFields } from "../audience-fields";
import { AUDIENCE_DEFAULTS, type AudienceFormValues } from "../audience-schema";

jest.mock("@/services", () =>
  jest
    .requireActual<{ audienceServicesMock: () => unknown }>("./audience-services-mock")
    .audienceServicesMock(),
);

const fetchClasses = mocked(Services.schoolOrganization.fetchClasses);
const fetchSections = mocked(Services.schoolOrganization.fetchSections);

const SIX = { id: "11111111-1111-4111-8111-111111111111", name: "Class 6" };
const SEVEN = { id: "22222222-2222-4222-8222-222222222222", name: "Class 7" };
const SEVEN_A = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "7-A",
  campus_id: "d1111111-1111-4111-8111-111111111111",
};
const SEVEN_B = {
  id: "44444444-4444-4444-8444-444444444444",
  name: "7-B",
  campus_id: "d1111111-1111-4111-8111-111111111111",
};

function Host({ initial }: { initial: AudienceFormValues }) {
  const [values, setValues] = useState(initial);
  return (
    <AudienceFields
      values={values}
      onChange={(patch) => {
        setValues((current) => ({ ...current, ...patch }));
      }}
      errors={{}}
      idPrefix="test"
    />
  );
}

describe("AudienceFields", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchClasses.mockResolvedValue([SIX, SEVEN]);
    fetchSections.mockImplementation(({ classId }) =>
      Promise.resolve(classId === SEVEN.id ? [SEVEN_A, SEVEN_B] : []),
    );
  });

  it("labels a class audience by who it reaches", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Host initial={AUDIENCE_DEFAULTS} />);

    await user.click(screen.getByRole("radio", { name: "Guardians of the selected classes" }));

    expect(await screen.findByRole("checkbox", { name: "Class 6" })).toBeInTheDocument();
  });

  it("finds the class a saved section audience was picked from", async () => {
    renderWithProviders(
      <Host
        initial={{ ...AUDIENCE_DEFAULTS, audience_type: "section", section_ids: [SEVEN_B.id] }}
      />,
    );

    expect(await screen.findByRole("checkbox", { name: "7-B" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "7-A" })).not.toBeChecked();
    expect(screen.getByRole("combobox", { name: "Class" })).toHaveTextContent("Class 7");
  });

  it("says how many sections are kept while their class is not found", async () => {
    renderWithProviders(
      <Host
        initial={{
          ...AUDIENCE_DEFAULTS,
          audience_type: "section",
          section_ids: ["gone-1", "gone-2"],
        }}
      />,
    );

    expect(
      await screen.findByText("2 sections are selected. Choose their class to change them."),
    ).toBeInTheDocument();
  });
});
