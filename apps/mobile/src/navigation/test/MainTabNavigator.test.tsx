import React from "react";
import { render } from "@testing-library/react-native";
import { ProvidersForTesting } from "../../../jesttest.setup";
import { Navigation } from "../MainTabNavigator";
import { setAppSettings } from "../../../AppSettings";
import { Labels } from "../../constants/Strings";
import { AlgaeRecordsContext } from "../../hooks/useAlgaeRecords";
import { makeAlgaeRecordsMock } from "../../mocks/useAlgaeRecords.mock";

// for Downloading / Saving / Idle animation
jest.useFakeTimers();

describe("Navigation test suite", () => {
  test("renders first run screen", () => {
    const { toJSON } = render(
      <ProvidersForTesting>
        <Navigation />
      </ProvidersForTesting>,
    );

    expect(toJSON()).toMatchSnapshot();
  });

  test("renders timeline screen", async () => {
    setAppSettings((prev) => ({ ...prev, showFirstRun: false }));
    const algaeRecords = makeAlgaeRecordsMock({
      isEmpty: true,
    });

    const { findByText } = render(
      <ProvidersForTesting>
        <AlgaeRecordsContext.Provider value={algaeRecords}>
          <Navigation />
        </AlgaeRecordsContext.Provider>
      </ProvidersForTesting>,
    );

    // with showFirstRun off, the app opens straight to the timeline (no Welcome screen);
    // a full snapshot isn't printable (navigation context getters in props)
    expect(await findByText(Labels.TimelineScreen.ExampleRecords)).toBeTruthy();
  });
});
