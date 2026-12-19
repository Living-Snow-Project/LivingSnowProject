import "@testing-library/jest-native/extend-expect";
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

// useNativeDriver for animations doesn't exist in test environment
// https://github.com/ptomasroos/react-native-scrollable-tab-view/issues/642
jest.mock("react-native/Libraries/Animated/NativeAnimatedHelper");

jest.mock("expo-font");

// local native module: jest-expo throws for native modules it has no mock for
jest.mock("./modules/background-uploader", () => ({
  startUpload: jest.fn(() => Promise.resolve("mock-upload-id")),
  startRecordUpload: jest.fn((options) =>
    Promise.resolve({
      uploadId: "mock-record-upload-id",
      photoUploadIds: options.photos.map(
        (_, index) => `mock-photo-upload-id-${index}`,
      ),
    }),
  ),
  cancelUpload: jest.fn(() => Promise.resolve()),
  getCompletedUploads: jest.fn(() => Promise.resolve([])),
  acknowledgeUploads: jest.fn(() => Promise.resolve()),
  addUploadProgressListener: jest.fn(() => ({ remove: jest.fn() })),
  addUploadCompleteListener: jest.fn(() => ({ remove: jest.fn() })),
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
