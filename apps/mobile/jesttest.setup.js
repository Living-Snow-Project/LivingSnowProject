import mockAsyncStorage from "@react-native-async-storage/async-storage/jest/async-storage-mock";
import { TamaguiProvider } from "tamagui";
import tamaguiConfig from "./tamagui.config";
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

// expo-task-manager / expo-background-task have no native module under jest
// in-memory stand-in for the expo-file-system "next" API (File / Directory / Paths)
// tests can inspect or seed files through the exported __files map
jest.mock("expo-file-system", () => {
  const files = new Map(); // uri -> base64 contents

  class File {
    constructor(...parts) {
      this.uri = parts.map((p) => (typeof p === "string" ? p : p.uri)).join("");
    }
    info() {
      return { exists: files.has(this.uri), size: this.size };
    }
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return files.has(this.uri) ? files.get(this.uri).length : 0;
    }
    base64Sync() {
      return files.get(this.uri) ?? "";
    }
    async bytes() {
      return new Uint8Array(Buffer.from(files.get(this.uri) ?? "", "base64"));
    }
    write(contents) {
      files.set(this.uri, contents);
    }
    move(destination) {
      files.set(destination.uri, files.get(this.uri) ?? "");
      files.delete(this.uri);
      this.uri = destination.uri;
    }
    delete() {
      files.delete(this.uri);
    }
    static async downloadFileAsync(url, destination) {
      files.set(destination.uri, "ZG93bmxvYWRlZA==");
      return destination;
    }
  }

  class Directory {
    constructor(uri) {
      this.uri = uri;
    }
    list() {
      return [...files.keys()]
        .filter((key) => key.startsWith(this.uri))
        .map((key) => new File(key));
    }
  }

  const Paths = {
    document: { uri: "file:///document/" },
    cache: { uri: "file:///cache/" },
  };

  return { File, Directory, Paths, __files: files };
});

// ImageManipulator.manipulate(uri).resize(...).renderAsync() -> image.saveAsync()
jest.mock("expo-image-manipulator", () => {
  let counter = 0; // unique temp file per manipulation (photos can resize concurrently)
  const manipulate = jest.fn((uri) => {
    const context = {
      resize: () => context,
      renderAsync: async () => ({
        saveAsync: async () => {
          const { File } = require("expo-file-system");
          counter += 1;
          const out = new File(`file:///cache/manipulated-${counter}.jpg`);
          out.write(new File(uri).base64Sync() || "bWFuaXB1bGF0ZWQ=");
          return { uri: out.uri, width: 1024, height: 768 };
        },
      }),
    };
    return context;
  });

  return { ImageManipulator: { manipulate }, SaveFormat: { JPEG: "jpeg" } };
});

// expo-location exports are not configurable, so jest.spyOn needs plain jest.fn()s
jest.mock("expo-location", () => ({
  ...jest.requireActual("expo-location"),
  requestForegroundPermissionsAsync: jest.fn(),
  watchPositionAsync: jest.fn(),
}));

jest.mock("expo-background-task", () => ({
  ...jest.requireActual("expo-background-task"),
  getStatusAsync: jest.fn(() => Promise.resolve(2)), // BackgroundTaskStatus.Available
  registerTaskAsync: jest.fn(() => Promise.resolve()),
  unregisterTaskAsync: jest.fn(() => Promise.resolve()),
}));

jest.mock("expo-task-manager", () => ({
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn(() => Promise.resolve(false)),
  unregisterTaskAsync: jest.fn(() => Promise.resolve()),
}));

// react-native-maps needs its native module; render plain Views under jest
jest.mock("react-native-maps", () => {
  const React = require("react");
  const { View } = require("react-native");
  const Mock = (props) => React.createElement(View, props, props.children);
  return { __esModule: true, default: Mock, Marker: Mock, Polygon: Mock };
});

// start every test with an empty in-memory file system
beforeEach(() => {
  require("expo-file-system").__files.clear();
});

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

// wraps components under test with the same Tamagui provider the app uses
function ProvidersForTesting({ children }) {
  return (
    <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
      {children}
    </TamaguiProvider>
  );
}

jest.mock("expo-localization", () => {
  const actual = jest.requireActual("expo-localization");

  return {
    ...actual,
    getLocales: () => [{ languageCode: "en" }],
  };
});

export { mockedNavigate, ProvidersForTesting };
