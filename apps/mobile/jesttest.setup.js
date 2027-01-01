import mockAsyncStorage from "@react-native-async-storage/async-storage/jest/async-storage-mock";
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

// native modules jest-expo mocks only partly, or not at all
jest.mock("expo-file-system", () =>
  require("./src/mocks/expoFileSystem.mock").createExpoFileSystemMock(),
);

// resizing writes a new file in the cache directory
jest.mock("expo-image-manipulator", () => ({
  ImageManipulator: {
    manipulate: (uri) => ({
      resize: () => ({
        renderAsync: async () => ({
          saveAsync: async () => {
            const { mockFiles } = jest.requireMock("expo-file-system");
            const resized = uri.replace("/documents/", "/cache/");
            mockFiles.add(resized);
            return { uri: resized };
          },
        }),
      }),
    }),
  },
}));

jest.mock("react-native-maps", () => ({
  __esModule: true,
  default: "MapView",
  Marker: "Marker",
  Polygon: "Polygon",
}));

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

jest.mock("expo-localization", () => {
  const actual = jest.requireActual("expo-localization");

  return {
    ...actual,
    getLocales: () => [{ languageCode: "en" }],
  };
});

export { mockedNavigate };
