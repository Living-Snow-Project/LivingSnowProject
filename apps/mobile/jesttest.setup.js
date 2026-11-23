import mockAsyncStorage from "@react-native-async-storage/async-storage/jest/async-storage-mock";
import { NativeBaseProvider } from "native-base";
import mockRNCNetInfo from "@react-native-community/netinfo/jest/netinfo-mock.js";

jest.mock("@react-native-community/netinfo", () => mockRNCNetInfo);

jest.mock("@react-native-async-storage/async-storage", () => mockAsyncStorage);

jest.mock("react-native-avoid-softinput", () => {
  const mock = require("react-native-avoid-softinput/jest/mock");

  /**
   * If needed, override mock like so:
   *
   * return Object.assign(mock, { useSoftInputState: jest.fn(() => ({ isSoftInputShown: true, softInputHeight: 300 })) });
   */

  return mock;
});

jest.mock("expo-font");

// expo-task-manager / expo-background-fetch have no native module under jest
jest.mock("expo-task-manager", () => ({
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn(() => Promise.resolve(false)),
  unregisterTaskAsync: jest.fn(() => Promise.resolve()),
}));

jest.mock("expo-background-fetch", () => {
  const actual = jest.requireActual("expo-background-fetch");
  return {
    ...actual,
    getStatusAsync: jest.fn(() =>
      Promise.resolve(actual.BackgroundFetchStatus.Available),
    ),
    registerTaskAsync: jest.fn(() => Promise.resolve()),
    unregisterTaskAsync: jest.fn(() => Promise.resolve()),
  };
});

jest.mock("expo-image-manipulator", () => ({
  ...jest.requireActual("expo-image-manipulator"),
  manipulateAsync: jest.fn(),
}));

// expo-location exports are not configurable in newer SDKs, so jest.spyOn
// needs them to be plain jest.fn()s
jest.mock("expo-location", () => ({
  ...jest.requireActual("expo-location"),
  requestForegroundPermissionsAsync: jest.fn(),
  watchPositionAsync: jest.fn(),
}));

// TimelineRow calls useNavigation
const mockedNavigate = jest.fn();

jest.mock("@react-navigation/native", () => {
  const actualNav = jest.requireActual("@react-navigation/native");
  return {
    ...actualNav,
    useNavigation: () => ({
      navigate: mockedNavigate,
    }),
  };
});

// https://docs.nativebase.io/testing
const inset = {
  frame: { x: 0, y: 0, width: 0, height: 0 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

function NativeBaseProviderForTesting({ children }) {
  return (
    <NativeBaseProvider initialWindowMetrics={inset}>
      {children}
    </NativeBaseProvider>
  );
}

jest.mock("expo-localization", () => {
  const actual = jest.requireActual("expo-localization");

  return {
    ...actual,
    getLocales: () => [{ languageCode: "en" }],
  };
});

export { mockedNavigate, NativeBaseProviderForTesting };
