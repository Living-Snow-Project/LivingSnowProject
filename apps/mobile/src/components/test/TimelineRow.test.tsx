import React from "react";
import { render, waitFor } from "@testing-library/react-native";
import {
  makeExampleRecord,
  makeExamplePhoto,
  AlgaeRecord,
} from "@livingsnow/record";
import { ProvidersForTesting } from "../../mocks/ProvidersForTesting";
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

  test("renders", async () => {
    const { getByText, toJSON } = render(
      <ProvidersForTesting>
        <TimelineRow
          record={expectedRecord.record}
          photos={expectedRecord.photos}
        />
      </ProvidersForTesting>,
    );

    // name = "test name"
    await waitFor(() => getByText("TN"));

    expect(toJSON()).toMatchSnapshot();
  });

  test("missing name", async () => {
    expectedRecord.record.name = undefined;

    const { getByText } = render(
      <ProvidersForTesting>
        <TimelineRow
          record={expectedRecord.record}
          photos={expectedRecord.photos}
        />
      </ProvidersForTesting>,
    );

    await waitFor(() => getByText(Labels.DefaultName));
  });
});
