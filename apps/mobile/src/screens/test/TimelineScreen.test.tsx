import React from "react";
import { Alert, AlertButton } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import NetInfo, {
  NetInfoChangeHandler,
  NetInfoState,
} from "@react-native-community/netinfo";
import { makeExampleRecord } from "@livingsnow/record";
import { DataResponseV3 } from "@livingsnow/network";
import {
  RootStackNavigationProp,
  TimelineScreenNavigationProp,
} from "../../navigation/Routes";
import { TimelineScreen } from "../TimelineScreen";
import {
  SettingsButton,
  NewRecordButton,
} from "../../navigation/MainTabNavigator";
import { Labels, TestIds } from "../../constants";
import { ProvidersForTesting, mockedNavigate } from "../../../jesttest.setup";
import { AlgaeRecordsContext } from "../../hooks/useAlgaeRecords";
import { makeAlgaeRecordsMock } from "../../mocks/useAlgaeRecords.mock";

jest.useFakeTimers();

// the pending record "..." button opens a native Alert with Edit / Delete / Cancel;
// press the menu, then press the Alert button with the given label
const pressPendingRecordAction = (
  getByTestId: (id: string) => any,
  label: string,
) => {
  const alertSpy = jest.spyOn(Alert, "alert");
  fireEvent.press(getByTestId(TestIds.RecordList.MenuTrigger));

  const buttons = alertSpy.mock.calls[alertSpy.mock.calls.length - 1][2] as
    | AlertButton[]
    | undefined;
  const button = buttons?.find((current) => current.text === label);

  if (!button || !button.onPress) {
    throw new Error(`pending record action "${label}" not found`);
  }

  act(() => button.onPress?.());
  alertSpy.mockRestore();
};

// TimelineScreen takes navigation input prop
const navigation = {} as TimelineScreenNavigationProp;
navigation.navigate = jest.fn();
navigation.addListener = jest.fn();

const downloadedRecord = {
  ...makeExampleRecord("Sample", "1"),
};

const pendingRecord = {
  ...makeExampleRecord("Sighting", "3"),
};

const setIsConnected = (isConnected: boolean): void => {
  jest.spyOn(NetInfo, "addEventListener").mockImplementationOnce((callback) => {
    callback({ isConnected } as NetInfoState);

    return () => {};
  });
};

const setupDownloadSuccess = () => {
  const algaeRecords = makeAlgaeRecordsMock();

  algaeRecords.getDownloaded = () => [
    { ...downloadedRecord, photos: {} },
    { ...makeExampleRecord("Sighting"), photos: {} },
  ];

  setIsConnected(true);

  return algaeRecords;
};

const setupDownloadFailed = () => {
  const algaeRecords = makeAlgaeRecordsMock({
    isEmpty: true,
  });

  algaeRecords.retryPending = jest.fn(() => Promise.reject());

  setIsConnected(true);

  return algaeRecords;
};

describe("TimelineScreen test suite", () => {
  test("renders", async () => {
    const algaeRecords = makeAlgaeRecordsMock({
      isEmpty: true,
    });

    setIsConnected(true);

    const { getByText, getByTestId } = render(
      <ProvidersForTesting>
        <AlgaeRecordsContext.Provider value={algaeRecords}>
          <TimelineScreen navigation={navigation} />
        </AlgaeRecordsContext.Provider>
      </ProvidersForTesting>,
    );

    await waitFor(() => getByText("Idle"));

    // a full snapshot of this screen is too large for pretty-format (the list data holds
    // React elements), so check the list and example records rendered instead
    expect(getByTestId(TestIds.TimelineScreen.FlatList)).toBeTruthy();
    expect(getByText(Labels.TimelineScreen.ExampleRecords)).toBeTruthy();
  });

  test("download records succeeds", async () => {
    const algaeRecords = setupDownloadSuccess();

    const { getByTestId, getByText } = render(
      <ProvidersForTesting>
        <AlgaeRecordsContext.Provider value={algaeRecords}>
          <TimelineScreen navigation={navigation} />
        </AlgaeRecordsContext.Provider>
      </ProvidersForTesting>,
    );

    await waitFor(() => getByTestId(downloadedRecord.id));

    expect(algaeRecords.fullSync).toBeCalledTimes(1);
    expect(getByText(Labels.TimelineScreen.DownloadedRecords)).toBeTruthy();
  });

  test("download records fails", async () => {
    const recordReducerActionsMock = setupDownloadFailed();

    const { getByText } = render(
      <ProvidersForTesting>
        <AlgaeRecordsContext.Provider value={recordReducerActionsMock}>
          <TimelineScreen navigation={navigation} />
        </AlgaeRecordsContext.Provider>
      </ProvidersForTesting>,
    );

    await waitFor(() => getByText(Labels.TimelineScreen.ExampleRecords));
    expect(recordReducerActionsMock.fullSync).toBeCalledTimes(1);
  });

  test("connection lost", async () => {
    setIsConnected(false);
    const { getByText } = render(
      <ProvidersForTesting>
        <AlgaeRecordsContext.Provider value={makeAlgaeRecordsMock()}>
          <TimelineScreen navigation={navigation} />
        </AlgaeRecordsContext.Provider>
      </ProvidersForTesting>,
    );

    await waitFor(() => getByText(Labels.StatusBar.NoConnection));
    expect(getByText(Labels.StatusBar.NoConnection)).toBeTruthy();
  });

  test("connection restored", async () => {
    let cacheCallback: NetInfoChangeHandler;

    jest
      .spyOn(NetInfo, "addEventListener")
      .mockImplementationOnce((callback) => {
        cacheCallback = callback;
        callback({ isConnected: false } as NetInfoState);
        return () => {};
      });

    const { getByText, queryByText } = render(
      <ProvidersForTesting>
        <AlgaeRecordsContext.Provider value={makeAlgaeRecordsMock()}>
          <TimelineScreen navigation={navigation} />
        </AlgaeRecordsContext.Provider>
      </ProvidersForTesting>,
    );

    await waitFor(() => getByText(Labels.StatusBar.NoConnection));
    expect(getByText(Labels.StatusBar.NoConnection)).toBeTruthy();

    await act(async () => cacheCallback({ isConnected: true } as NetInfoState));
    expect(queryByText(Labels.StatusBar.NoConnection)).toBeFalsy();
  });

  test("pull to refresh with connection", async () => {
    const algaeRecords = setupDownloadSuccess();

    const { getByText, getByTestId } = render(
      <ProvidersForTesting>
        <AlgaeRecordsContext.Provider value={algaeRecords}>
          <TimelineScreen navigation={navigation} />
        </AlgaeRecordsContext.Provider>
      </ProvidersForTesting>,
    );

    await waitFor(() =>
      getByTestId(algaeRecords.getDownloaded()[0].id.toString()),
    );
    expect(getByText(Labels.TimelineScreen.DownloadedRecords)).toBeTruthy();

    await act(async () =>
      getByTestId(TestIds.TimelineScreen.FlatList).props.onRefresh(),
    );

    expect(getByText(Labels.TimelineScreen.DownloadedRecords)).toBeTruthy();
  });

  test("pull to refresh without connection", async () => {
    setIsConnected(false);

    const { getByText, getByTestId } = render(
      <ProvidersForTesting>
        <AlgaeRecordsContext.Provider
          value={makeAlgaeRecordsMock({ isEmpty: true })}
        >
          <TimelineScreen navigation={navigation} />
        </AlgaeRecordsContext.Provider>
      </ProvidersForTesting>,
    );

    await act(async () =>
      getByTestId(TestIds.TimelineScreen.FlatList).props.onRefresh(),
    );

    expect(getByText(Labels.TimelineScreen.ExampleRecords)).toBeTruthy();
  });

  test("onEndReached download records", async () => {
    const algaeRecords = makeAlgaeRecordsMock();

    const original = algaeRecords.getDownloaded;
    algaeRecords.getDownloaded = () => [{ ...downloadedRecord, photos: {} }];

    const { getByText, getByTestId } = render(
      <ProvidersForTesting>
        <AlgaeRecordsContext.Provider value={algaeRecords}>
          <TimelineScreen navigation={navigation} />
        </AlgaeRecordsContext.Provider>
      </ProvidersForTesting>,
    );

    await waitFor(() => getByText("No Internet Connection"));

    await waitFor(() =>
      getByTestId(algaeRecords.getDownloaded()[0].id.toString()),
    );

    await act(async () => {
      const { props } = await waitFor(() =>
        getByTestId(TestIds.TimelineScreen.FlatList),
      );

      await props.onEndReached();
      await waitFor(() => getByText(Labels.TimelineScreen.DownloadedRecords));
    });

    algaeRecords.getDownloaded = original;
  });

  test("navigate to SettingsScreen", () => {
    const navigationInner = {} as RootStackNavigationProp;
    navigationInner.navigate = jest.fn();

    const { getByTestId } = render(
      <ProvidersForTesting>
        <SettingsButton navigation={navigationInner} />
      </ProvidersForTesting>,
    );

    fireEvent.press(getByTestId(TestIds.TimelineScreen.SettingsButton));

    expect(navigationInner.navigate).toBeCalledWith("Settings");
  });

  test("navigate to RecordScreen", async () => {
    const navigationInner = {} as RootStackNavigationProp;
    navigationInner.navigate = jest.fn();

    const { getByTestId } = render(
      <ProvidersForTesting>
        <NewRecordButton navigation={navigationInner} />
      </ProvidersForTesting>,
    );

    fireEvent.press(getByTestId(TestIds.TimelineScreen.NewRecordButton));

    expect(navigationInner.navigate).toBeCalledWith("Record");
  });

  test("navigate to RecordDetailsScreen", async () => {
    const algaeRecords = setupDownloadSuccess();

    const { getByTestId } = render(
      <ProvidersForTesting>
        <AlgaeRecordsContext.Provider value={algaeRecords}>
          <TimelineScreen navigation={navigation} />
        </AlgaeRecordsContext.Provider>
      </ProvidersForTesting>,
    );

    await waitFor(() => getByTestId(downloadedRecord.id));

    fireEvent.press(getByTestId(downloadedRecord.id));

    // TimelineRow is called with either DataResponseV3 or MinimalAlgaeRecord depending on if Downloaded or Pending
    // for Pending, expected type is MinimalAlgaeRecord type
    const expected: DataResponseV3 = {
      ...downloadedRecord,
      photos: {},
    };

    expect(algaeRecords.fullSync).toBeCalledTimes(1);
    expect(mockedNavigate).toBeCalledWith("RecordDetails", {
      record: JSON.stringify({ record: expected }),
    });

    mockedNavigate.mockClear();
  });

  describe("Pending records tests", () => {
    test("pending records render", async () => {
      const algaeRecordsInner = setupDownloadFailed();

      algaeRecordsInner.getPending = () => [
        { record: pendingRecord, photos: [], requestId: "" },
      ];

      const { getByTestId, getByText } = render(
        <ProvidersForTesting>
          <AlgaeRecordsContext.Provider value={algaeRecordsInner}>
            <TimelineScreen navigation={navigation} />
          </AlgaeRecordsContext.Provider>
        </ProvidersForTesting>,
      );

      // visible
      await waitFor(() => getByTestId(pendingRecord.id));
      expect(algaeRecordsInner.fullSync).toBeCalledTimes(1);
      expect(getByText(Labels.TimelineScreen.PendingRecords)).toBeTruthy();
    });

    // common variables for remainder of pending record tests
    const algaeRecords = makeAlgaeRecordsMock();
    const customRender = () => {
      const renderResult = render(
        <ProvidersForTesting>
          <AlgaeRecordsContext.Provider value={algaeRecords}>
            <TimelineScreen navigation={navigation} />
          </AlgaeRecordsContext.Provider>
        </ProvidersForTesting>,
      );

      return renderResult;
    };

    test("delete pending record", async () => {
      setIsConnected(false);

      const { getByTestId, getByText } = customRender();

      expect(getByText(Labels.TimelineScreen.PendingRecords)).toBeTruthy();

      pressPendingRecordAction(
        getByTestId,
        Labels.Modal.PendingRecordActions.delete,
      );

      expect(getByText(Labels.Modal.PendingRecord.header)).toBeTruthy();
      fireEvent.press(getByTestId(TestIds.Modal.ConfirmButton));

      expect(algaeRecords.delete).toBeCalledTimes(1);
    });

    test("cancel delete record", () => {
      setIsConnected(false);

      const { getByTestId, getByText } = customRender();

      expect(getByText(Labels.TimelineScreen.PendingRecords)).toBeTruthy();

      pressPendingRecordAction(
        getByTestId,
        Labels.Modal.PendingRecordActions.delete,
      );

      expect(getByText(Labels.Modal.PendingRecord.header)).toBeTruthy();
      fireEvent.press(getByTestId(TestIds.Modal.NoButton));
    });

    test("edit record", () => {
      setIsConnected(false);

      const { getByTestId, getByText } = customRender();

      expect(getByText(Labels.TimelineScreen.PendingRecords)).toBeTruthy();

      pressPendingRecordAction(
        getByTestId,
        Labels.Modal.PendingRecordActions.edit,
      );

      expect(mockedNavigate).toBeCalledWith("Record", {
        record: JSON.stringify(algaeRecords.getPending()[0].record),
        requestId: "",
      });
    });
  });
});
