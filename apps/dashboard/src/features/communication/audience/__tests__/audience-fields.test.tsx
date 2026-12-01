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
const fetchActiveSections = mocked(Services.schoolOrganization.fetchActiveSections);

const SIX = { id: "11111111-1111-4111-8111-111111111111", name: "Class 6" };
const SEVEN = { id: "22222222-2222-4222-8222-222222222222", name: "Class 7" };
const CAMPUS = "d1111111-1111-4111-8111-111111111111";
/** A class that is no longer active: no checkbox, so a change leaves it out. */
const GONE_CLASS_ID = "55555555-5555-4555-8555-555555555555";
const SEVEN_A = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "7-A",
  campus_id: CAMPUS,
  class_id: SEVEN.id,
};
const SEVEN_B = {
  id: "44444444-4444-4444-8444-444444444444",
  name: "7-B",
  campus_id: CAMPUS,
  class_id: SEVEN.id,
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
    fetchActiveSections.mockResolvedValue([SEVEN_A, SEVEN_B]);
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

  it("finds a section audience's class from one read of every active section", async () => {
    renderWithProviders(
      <Host
        initial={{ ...AUDIENCE_DEFAULTS, audience_type: "section", section_ids: [SEVEN_A.id] }}
      />,
    );

    expect(await screen.findByRole("checkbox", { name: "7-A" })).toBeChecked();
    expect(fetchActiveSections).toHaveBeenCalledTimes(1);
    expect(fetchSections).toHaveBeenCalledTimes(1);
    expect(fetchSections).toHaveBeenCalledWith({ classId: SEVEN.id, isActive: true });
  });

  it("says how many saved classes are no longer active, and a change leaves them out", async () => {
    const user = userEvent.setup();
    const onChange = jest.fn();
    renderWithProviders(
      <AudienceFields
        values={{
          ...AUDIENCE_DEFAULTS,
          audience_type: "class",
          class_ids: [GONE_CLASS_ID, SIX.id],
        }}
        onChange={onChange}
        errors={{}}
        idPrefix="test"
      />,
    );

    expect(
      await screen.findByText(
        "1 saved class is no longer active, so a change to this audience leaves it out.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Class 7" }));
    expect(onChange).toHaveBeenLastCalledWith({ class_ids: [SIX.id, SEVEN.id] });
  });

  it("reads no class or section list without school.class.view", async () => {
    renderWithProviders(
      <AudienceFields
        values={{ ...AUDIENCE_DEFAULTS, audience_type: "section", section_ids: [SEVEN_A.id] }}
        onChange={jest.fn()}
        errors={{}}
        idPrefix="test"
        canReadClasses={false}
      />,
    );

    expect(
      await screen.findByText("1 section is selected. Choose their class to change them."),
    ).toBeInTheDocument();
    expect(fetchClasses).not.toHaveBeenCalled();
    expect(fetchActiveSections).not.toHaveBeenCalled();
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
