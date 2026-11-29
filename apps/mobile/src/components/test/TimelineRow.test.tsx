import React from "react";
import { render, waitFor } from "@testing-library/react-native";
import {
  makeExampleRecord,
  makeExamplePhoto,
  AlgaeRecord,
} from "@livingsnow/record";
import { ProvidersForTesting } from "../../../jesttest.setup";
import { TimelineRow } from "../screens";
import { Labels } from "../../constants";
import { MinimalAlgaeRecordV3 } from "../../../types";

describe("TimelineRow test suite", () => {
  const expectedRecord: MinimalAlgaeRecordV3 = {
    record: {} as AlgaeRecord,
    photos: undefined,
  };

  beforeEach(() => {
    expectedRecord.record = makeExampleRecord("Sample");
    expectedRecord.photos = [makeExamplePhoto({ width: 720, height: 480 })];
  });

  test("renders", () => {
    const { getByText, toJSON } = render(
      <ProvidersForTesting>
        <TimelineRow
          record={expectedRecord.record}
          photos={expectedRecord.photos}
        />
      </ProvidersForTesting>,
    );

    // name = "test name"
    waitFor(() => getByText("TN"));

    expect(toJSON()).toMatchSnapshot();
  });

  test("missing name", () => {
    expectedRecord.record.name = undefined;

    const { getByText } = render(
      <ProvidersForTesting>
        <TimelineRow
          record={expectedRecord.record}
          photos={expectedRecord.photos}
        />
      </ProvidersForTesting>,
    );

    waitFor(() => getByText(Labels.DefaultName));
  });
});
