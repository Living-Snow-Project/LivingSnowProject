import React from "react";
import { render, waitFor } from "@testing-library/react-native";
import { File } from "expo-file-system";
import NetInfo, { NetInfoState } from "@react-native-community/netinfo";
import {
  makeExamplePhoto,
  makeExampleRecord,
  recordDateFormat,
  Photo,
} from "@livingsnow/record";
import { ProvidersForTesting } from "../../../jesttest.setup";
import { RecordDetailsScreenRouteProp } from "../../navigation/Routes";
import { RecordDetailsScreen } from "../RecordDetailsScreen";
import { productionExampleRecord } from "../../record/Record";
import { Labels } from "../../constants/Strings";
import { MinimalAlgaeRecordV3 } from "../../../types";

// https://github.com/expo/expo/issues/23591
jest.mock("expo-font");

jest
  .spyOn(NetInfo, "fetch")
  .mockResolvedValue({ isConnected: true } as NetInfoState);

function setPhotosHeight(photos: Photo[]) {
  photos[0].width = 758;
  photos[0].height = 512;
  photos[1].width = 758;
  photos[1].height = 1024;
}

describe("RecordDetailsScreen test suite", () => {
  test("sample with remote photos", async () => {
    const record = makeExampleRecord("Sample");
    const photos = [
      makeExamplePhoto({ isLocal: false }),
      makeExamplePhoto({ isLocal: false }),
    ];

    setPhotosHeight(photos);

    const minimalRecord: MinimalAlgaeRecordV3 = {
      record,
      photos,
    };

    const route = {
      params: {
        record: JSON.stringify(minimalRecord),
      },
    } as RecordDetailsScreenRouteProp;

    // photos are not on disk (in-memory expo-file-system mock), so both are downloaded then resized

    const { getByText, toJSON } = render(
      <ProvidersForTesting>
        <RecordDetailsScreen route={route} />
      </ProvidersForTesting>,
    );

    await waitFor(() => getByText(Labels.RecordDetailsScreen.DataSheet));

    expect(toJSON()).toMatchSnapshot();

    // TODO: was never upated for size/colors
    if (
      record.name &&
      record.organization &&
      record.tubeId &&
      record.locationDescription &&
      record.notes
    ) {
      expect(getByText(new RegExp(record.type))).toBeTruthy();
      expect(getByText(new RegExp(record.name))).toBeTruthy();
      expect(getByText(new RegExp(record.organization))).toBeTruthy();
      expect(getByText(new RegExp(recordDateFormat(record.date)))).toBeTruthy();
      expect(getByText(new RegExp(record.tubeId))).toBeTruthy();
      expect(getByText(new RegExp(record.latitude.toString()))).toBeTruthy();
      expect(getByText(new RegExp(record.longitude.toString()))).toBeTruthy();
      expect(getByText(new RegExp(record.locationDescription))).toBeTruthy();
      expect(getByText(new RegExp(record.notes))).toBeTruthy();
    } else {
      throw Error("one expected field was undefined");
    }
  });

  test("sample with remote photos, photo download fails", async () => {
    const record = makeExampleRecord("Sample");
    const photos = [
      makeExamplePhoto({ isLocal: false }),
      makeExamplePhoto({ isLocal: false }),
    ];

    setPhotosHeight(photos);

    const minimalRecord: MinimalAlgaeRecordV3 = {
      record,
      photos,
    };

    const route = {
      params: {
        record: JSON.stringify(minimalRecord),
      },
    } as RecordDetailsScreenRouteProp;

    jest
      .spyOn(File, "downloadFileAsync")
      .mockRejectedValueOnce(new Error("404"))
      .mockRejectedValueOnce(new Error("404"));

    const { getAllByText, getByText, toJSON } = render(
      <ProvidersForTesting>
        <RecordDetailsScreen route={route} />
      </ProvidersForTesting>,
    );

    await waitFor(() => getAllByText("Error"));

    expect(toJSON()).toMatchSnapshot();

    if (
      record.name &&
      record.organization &&
      record.tubeId &&
      record.locationDescription &&
      record.notes
    ) {
      expect(getByText(new RegExp(record.type))).toBeTruthy();
      expect(getByText(new RegExp(record.name))).toBeTruthy();
      expect(getByText(new RegExp(record.organization))).toBeTruthy();
      expect(getByText(new RegExp(recordDateFormat(record.date)))).toBeTruthy();
      expect(getByText(new RegExp(record.tubeId))).toBeTruthy();
      expect(getByText(new RegExp(record.latitude.toString()))).toBeTruthy();
      expect(getByText(new RegExp(record.longitude.toString()))).toBeTruthy();
      expect(getByText(new RegExp(record.locationDescription))).toBeTruthy();
      expect(getByText(new RegExp(record.notes))).toBeTruthy();
    } else {
      throw Error("one expected field was undefined");
    }
  });

  test("example record with compiled photo", async () => {
    const sample = productionExampleRecord();

    const route = {
      params: {
        record: JSON.stringify(sample),
      },
    } as RecordDetailsScreenRouteProp;

    const { getByText, toJSON } = render(
      <ProvidersForTesting>
        <RecordDetailsScreen route={route} />
      </ProvidersForTesting>,
    );

    await waitFor(() => getByText(Labels.RecordDetailsScreen.DataSheet));

    const { record } = sample;

    expect(toJSON()).toMatchSnapshot();

    if (
      record.name &&
      record.organization &&
      record.tubeId &&
      record.locationDescription &&
      record.notes
    ) {
      expect(getByText(new RegExp(record.type))).toBeTruthy();
      expect(getByText(new RegExp(record.name))).toBeTruthy();
      expect(getByText(new RegExp(record.organization))).toBeTruthy();
      expect(getByText(new RegExp(recordDateFormat(record.date)))).toBeTruthy();
      expect(getByText(new RegExp(record.tubeId))).toBeTruthy();
      expect(getByText(new RegExp(record.latitude.toString()))).toBeTruthy();
      expect(getByText(new RegExp(record.longitude.toString()))).toBeTruthy();
      expect(getByText(new RegExp(record.locationDescription))).toBeTruthy();
      expect(getByText(new RegExp(record.notes))).toBeTruthy();
    } else {
      throw Error("one expected field was undefined");
    }
  });

  test("sighting without photos", async () => {
    const sighting: MinimalAlgaeRecordV3 = {
      record: { ...makeExampleRecord("Sighting") },
    };

    const route = {
      params: {
        record: JSON.stringify(sighting),
      },
    } as RecordDetailsScreenRouteProp;

    const { getByText, queryByText } = render(
      <ProvidersForTesting>
        <RecordDetailsScreen route={route} />
      </ProvidersForTesting>,
    );

    await waitFor(() => getByText(Labels.RecordDetailsScreen.DataSheet));

    const { record } = sighting;

    if (
      record.name &&
      record.organization &&
      record.locationDescription &&
      record.notes
    ) {
      expect(getByText(new RegExp(record.type))).toBeTruthy();
      expect(getByText(new RegExp(record.name))).toBeTruthy();
      expect(getByText(new RegExp(record.organization))).toBeTruthy();
      expect(getByText(new RegExp(recordDateFormat(record.date)))).toBeTruthy();
      expect(queryByText(new RegExp(Labels.TubeId))).toBeFalsy();
      expect(getByText(new RegExp(record.latitude.toString()))).toBeTruthy();
      expect(getByText(new RegExp(record.longitude.toString()))).toBeTruthy();
      expect(getByText(new RegExp(record.locationDescription))).toBeTruthy();
      expect(getByText(new RegExp(record.notes))).toBeTruthy();
    } else {
      throw Error("one expected field was undefined");
    }
  });

  test("sighting omit all optional fields", async () => {
    const sighting: MinimalAlgaeRecordV3 = {
      record: {
        ...makeExampleRecord("Sighting"),
        organization: undefined,
        tubeId: undefined,
        locationDescription: undefined,
        notes: undefined,
      },
    };

    const route = {
      params: {
        record: JSON.stringify(sighting),
      },
    } as RecordDetailsScreenRouteProp;

    const { getByText, queryByText } = render(
      <ProvidersForTesting>
        <RecordDetailsScreen route={route} />
      </ProvidersForTesting>,
    );

    await waitFor(() => getByText(Labels.RecordDetailsScreen.DataSheet));

    const { record } = sighting;

    if (record.name) {
      expect(getByText(new RegExp(record.type))).toBeTruthy();
      expect(queryByText(new RegExp(record.name))).toBeTruthy();
      expect(queryByText(Labels.Organization)).toBeFalsy();
      expect(getByText(new RegExp(recordDateFormat(record.date)))).toBeTruthy();
      expect(getByText(new RegExp(record.latitude.toString()))).toBeTruthy();
      expect(getByText(new RegExp(record.longitude.toString()))).toBeTruthy();
      expect(queryByText(Labels.TubeId)).toBeFalsy();
      expect(
        queryByText(Labels.RecordDetailsScreen.LocationDescription),
      ).toBeFalsy();
      expect(queryByText(Labels.RecordDetailsScreen.Notes)).toBeFalsy();
    } else {
      throw Error("name field was not found");
    }
  });

  // "last test" because we are lazy with NetInfo.fetch mock
  test("sample with remote photos, offline mode", async () => {
    const record = makeExampleRecord("Sample");
    const photos = [
      makeExamplePhoto({ isLocal: false }),
      makeExamplePhoto({ isLocal: false }),
    ];

    setPhotosHeight(photos);

    const minimalRecord: MinimalAlgaeRecordV3 = {
      record,
      photos,
    };

    const route = {
      params: {
        record: JSON.stringify(minimalRecord),
      },
    } as RecordDetailsScreenRouteProp;

    jest
      .spyOn(NetInfo, "fetch")
      .mockResolvedValueOnce({ isConnected: false } as NetInfoState)
      .mockResolvedValueOnce({ isConnected: false } as NetInfoState);

    const { getByText, toJSON } = render(
      <ProvidersForTesting>
        <RecordDetailsScreen route={route} />
      </ProvidersForTesting>,
    );

    await waitFor(() => getByText(Labels.RecordDetailsScreen.DataSheet));

    expect(toJSON()).toMatchSnapshot();

    if (
      record.name &&
      record.organization &&
      record.tubeId &&
      record.locationDescription &&
      record.notes
    ) {
      expect(getByText(new RegExp(record.type))).toBeTruthy();
      expect(getByText(new RegExp(record.name))).toBeTruthy();
      expect(getByText(new RegExp(record.organization))).toBeTruthy();
      expect(getByText(new RegExp(recordDateFormat(record.date)))).toBeTruthy();
      expect(getByText(new RegExp(record.tubeId))).toBeTruthy();
      expect(getByText(new RegExp(record.latitude.toString()))).toBeTruthy();
      expect(getByText(new RegExp(record.longitude.toString()))).toBeTruthy();
      expect(getByText(new RegExp(record.locationDescription))).toBeTruthy();
      expect(getByText(new RegExp(record.notes))).toBeTruthy();
    } else {
      throw Error("one expected field was undefined");
    }
  });
});
