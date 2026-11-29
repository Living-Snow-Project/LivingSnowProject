import mockAsyncStorage from "@react-native-async-storage/async-storage/jest/async-storage-mock";
import {
  AlgaeRecordType,
  makeExamplePhoto,
  makeExampleRecord,
} from "@livingsnow/record";
import { DataResponseV3 } from "@livingsnow/network";
import { PendingPhotoV3, PendingPhotosV3 } from "../../../types";
import * as Storage from "../Storage";
import { AppSettings } from "../../../types/AppSettings";
import { Errors } from "../../constants/Strings";

const makeTestAppConfig = (): AppSettings => ({
  name: "Test Name",
  organization: "Test Org",
  showFirstRun: true,
  showGpsWarning: false,
  colorMode: "light",
  language: "en",
});

const makePendingPhoto = (): PendingPhotoV3 => ({
  ...makeExamplePhoto({ isLocal: true }),
  requestId: "photo-request-id",
});

// pending (not yet uploaded) records carry the requestId used to de-duplicate uploads
const makePendingRecord = (
  type: AlgaeRecordType,
  id?: string,
): Storage.PendingAlgaeRecordV3 => ({
  ...makeExampleRecord(type, id),
  requestId: `request-${id ?? "1234"}`,
});

const mockOneAsyncStorageFailure = (
  method: keyof typeof mockAsyncStorage,
): Error => {
  const error = new Error(`mocked ${method} error`);
  jest.spyOn(mockAsyncStorage, method).mockRejectedValueOnce(error);

  return error;
};

describe("Storage test suite", () => {
  afterEach(() => {
    Storage.clearPendingRecordsV3();
    Storage.clearPendingPhotosV3();
  });

  describe("AppConfig tests", () => {
    test("loadAppConfig succeeds with empty config", async () => {
      const received = await Storage.loadAppConfig();
      expect(received).toEqual(null);
    });

    test("loadAppConfig fails", async () => {
      const expected: AppSettings = makeTestAppConfig();

      await Storage.saveAppConfig(expected);
      const received = await Storage.loadAppConfig();
      expect(received).toEqual(expected);

      mockOneAsyncStorageFailure("getItem");

      const receivedFailure = await Storage.loadAppConfig();
      expect(receivedFailure).toEqual(null);
    });

    test("saveAppConfig succeeds", async () => {
      const expected: AppSettings = makeTestAppConfig();

      await Storage.saveAppConfig(expected);
      const received = await Storage.loadAppConfig();
      expect(received).toEqual(expected);
    });

    test("saveAppConfig empty input doesn't overwrite existing config", async () => {
      const expected: AppSettings = makeTestAppConfig();

      await Storage.saveAppConfig(expected);
      let received = await Storage.loadAppConfig();
      expect(received).toEqual(expected);

      // @ts-ignore
      await Storage.saveAppConfig(null);
      received = await Storage.loadAppConfig();
      expect(received).toEqual(expected);
    });

    test("saveAppConfig fails", async () => {
      const expected: AppSettings = makeTestAppConfig();
      const expectedError = mockOneAsyncStorageFailure("setItem");

      const received = await Storage.saveAppConfig(expected);
      expect(received).toEqual(expectedError);
    });
  });

  describe("pendingRecords tests", () => {
    test("loadPendingRecords succeeds with no records", async () => {
      const received = await Storage.loadPendingRecordsV3();
      expect(received).toEqual([]);
    });

    test("loadPendingRecords fails", async () => {
      mockOneAsyncStorageFailure("getItem");
      const received = await Storage.loadPendingRecordsV3();
      expect(received).toEqual([]);
    });

    test("savePendingRecords succeeds", async () => {
      const expected = [
        makePendingRecord("Sample"),
        makePendingRecord("Sighting"),
      ];

      const received = await Storage.savePendingRecordsV3(expected);
      expect(received).toEqual(expected);

      const pending = await Storage.loadPendingRecordsV3();
      expect(pending).toEqual(received);
    });

    test("savePendingRecords with empty records doesn't overwrite existing records", async () => {
      const expected = [
        makePendingRecord("Sample"),
        makePendingRecord("Sighting"),
      ];

      let received = await Storage.savePendingRecordsV3(expected);
      expect(received).toEqual(expected);

      // @ts-ignore
      received = await Storage.savePendingRecordsV3(null);
      expect(received).toEqual(expected);

      const pending = await Storage.loadPendingRecordsV3();
      expect(pending).toEqual(received);
    });

    test("savePendingRecords fails", async () => {
      const expected = [makePendingRecord("Sighting")];
      const expectedError = mockOneAsyncStorageFailure("setItem");

      const received = await Storage.savePendingRecordsV3(expected);
      expect(received).toEqual(expectedError);
    });

    test("deletePendingRecord removes record", async () => {
      const expected = [
        makePendingRecord("Sample", "1"),
        makePendingRecord("Sighting", "2"),
        makePendingRecord("Sample", "3"),
      ];

      await Storage.savePendingRecordsV3(expected);
      const received = await Storage.deletePendingRecordV3(expected[1].id);
      const newExpected = [expected[0], expected[2]];
      expect(received).toEqual(newExpected);
    });

    test("deletePendingRecord with record that does not exist", async () => {
      const expected = [
        makePendingRecord("Sample", "1"),
        makePendingRecord("Sighting", "2"),
        makePendingRecord("Sample", "3"),
      ];

      await Storage.savePendingRecordsV3(expected);
      const received = await Storage.deletePendingRecordV3(
        makePendingRecord("Sample").id,
      );

      expect(received).toEqual(expected);
    });

    test("deleteRecord empty record", async () => {
      const expected = [
        makePendingRecord("Sample", "1"),
        makePendingRecord("Sighting", "2"),
        makePendingRecord("Sample", "3"),
      ];

      await Storage.savePendingRecordsV3(expected);
      // @ts-ignore
      const received = await Storage.deletePendingRecordV3(null);
      expect(received).toEqual(expected);
    });

    test("clearPendingRecords succeeds", async () => {
      const expected = [
        makePendingRecord("Sample"),
        makePendingRecord("Sighting"),
      ];

      await Storage.savePendingRecordsV3(expected);
      let received = await Storage.loadPendingRecordsV3();
      expect(received).toEqual(expected);

      await Storage.clearPendingRecordsV3();
      received = await Storage.loadPendingRecordsV3();
      expect(received).toEqual([]);
    });

    test("clearPendingRecords fails", async () => {
      const expected = [
        makePendingRecord("Sample"),
        makePendingRecord("Sighting"),
      ];

      let received = await Storage.savePendingRecordsV3(expected);
      expect(received).toEqual(expected);

      const pending = await Storage.loadPendingRecordsV3();
      expect(pending).toEqual(received);

      const expectedError = mockOneAsyncStorageFailure("removeItem");
      const receievedError = await Storage.clearPendingRecordsV3();
      expect(receievedError).toEqual(expectedError);

      await Storage.clearPendingRecordsV3();
      received = await Storage.loadPendingRecordsV3();
      expect(received).toEqual([]);
    });

    test("savePendingRecord succeeds", async () => {
      const expected = makePendingRecord("Sample");

      const received = await Storage.savePendingRecordV3(expected);
      expect(received[0]).toEqual(expected);

      const pending = await Storage.loadPendingRecordsV3();
      expect(pending).toEqual(received);
    });

    test("savePendingRecord with empty record doesn't change existing records", async () => {
      const expected = makePendingRecord("Sample");

      let received = await Storage.savePendingRecordV3(expected);
      expect(received[0]).toEqual(expected);

      // @ts-ignore
      received = await Storage.savePendingRecordV3(null);
      expect(received[0]).toEqual(expected);

      const pending = await Storage.loadPendingRecordsV3();
      expect(pending).toEqual(received);
    });

    test("savePendingRecord fails", async () => {
      const expected = makePendingRecord("Sighting");
      const expectedError = mockOneAsyncStorageFailure("setItem");

      const received = await Storage.savePendingRecordV3(expected);
      expect(received).toEqual(expectedError);
    });

    test("updatePendingRecord succeeds", async () => {
      const expected = makePendingRecord("Sample");

      let received = await Storage.savePendingRecordV3(expected);
      expect(received[0]).toEqual(expected);

      const pending = await Storage.loadPendingRecordsV3();
      expect(pending).toEqual(received);

      expected.type = "Sighting";
      expected.latitude = 555.5555;
      expected.longitude = -333.6666;
      delete expected.tubeId;
      delete expected.locationDescription;
      delete expected.notes;

      received = await Storage.updatePendingRecordV3(expected);
      expect(received[0]).toEqual(expected);
    });

    test("updatePendingRecord fails", async () => {
      try {
        await Storage.updatePendingRecordV3(makePendingRecord("Sample"));
        fail("updatePendingRecord was expected to fail");
      } catch (error) {
        expect(error).toEqual(Errors.recordNotFound);
      }
    });
  });

  describe("cachedRecords tests", () => {
    test("loadCachedRecords succeeds with no records", async () => {
      const received = await Storage.loadCachedRecordsV3();
      expect(received).toEqual([]);
    });

    test("loadCachedRecords fails", async () => {
      mockOneAsyncStorageFailure("getItem");
      const received = await Storage.loadCachedRecordsV3();
      expect(received).toEqual([]);
    });

    test("saveCachedRecords succeeds", async () => {
      const expected = [
        makeExampleRecord("Sample"),
        makeExampleRecord("Sighting"),
      ];

      const received = await Storage.saveCachedRecordsV3(
        expected as DataResponseV3[],
      );

      expect(received).toEqual(expected);

      const pending = await Storage.loadCachedRecordsV3();
      expect(pending).toEqual(received);
    });

    test("saveCachedRecords with empty records doesn't overwrite existing records", async () => {
      const expected = [
        makeExampleRecord("Sample"),
        makeExampleRecord("Sighting"),
      ];

      let received = await Storage.saveCachedRecordsV3(
        expected as DataResponseV3[],
      );
      expect(received).toEqual(expected);

      // @ts-ignore
      received = await Storage.saveCachedRecordsV3(null);
      expect(received).toEqual(expected);

      const pending = await Storage.loadCachedRecordsV3();
      expect(pending).toEqual(received);
    });

    test("saveCachedRecords fails", async () => {
      const expected = [makeExampleRecord("Sighting")];
      const expectedError = mockOneAsyncStorageFailure("setItem");

      const received = await Storage.saveCachedRecordsV3(
        expected as DataResponseV3[],
      );
      expect(received).toEqual(expectedError);
    });
  });

  describe("pending photos tests", () => {
    test("load succeeds with no photos", async () => {
      const received = await Storage.loadPendingPhotosV3();
      expect(received).toEqual(new Map());
    });

    test("load fails", async () => {
      const expectedError = mockOneAsyncStorageFailure("getItem");

      try {
        await Storage.loadPendingPhotosV3();
        throw new Error("loadPendingPhotos was expected to reject");
      } catch (error) {
        expect(error).toEqual(expectedError);
      }
    });

    test("save succeeds", async () => {
      const expected: PendingPhotosV3 = new Map<string, PendingPhotoV3[]>();
      expected.set("1", [makePendingPhoto()]);

      const saved = await Storage.savePendingPhotosV3(expected);
      expect(saved).toEqual(expected);

      const loaded = await Storage.loadPendingPhotosV3();
      expect(loaded).toEqual(expected);
    });

    test("save with empty photos doesn't overwrite existing photos", async () => {
      const expected: PendingPhotosV3 = new Map<string, PendingPhotoV3[]>();
      expected.set("1", [makePendingPhoto()]);

      let saved = await Storage.savePendingPhotosV3(expected);
      expect(saved).toEqual(expected);

      // @ts-ignore
      saved = await Storage.savePendingPhotosV3(undefined);
      expect(saved).toEqual(expected);

      const loaded = await Storage.loadPendingPhotosV3();
      expect(loaded).toEqual(expected);
    });

    test("save fails", async () => {
      const expected: PendingPhotosV3 = new Map<string, PendingPhotoV3[]>();
      expected.set("1", [makePendingPhoto()]);

      const expectedError = mockOneAsyncStorageFailure("setItem");

      try {
        await Storage.savePendingPhotosV3(expected);
        throw new Error("Storage.savePendingPhotosV3 was supposed to reject");
      } catch (error) {
        expect(error).toEqual(expectedError);
      }
    });

    test("clear succeeds", async () => {
      const expected: PendingPhotosV3 = new Map<string, PendingPhotoV3[]>();
      expected.set("1", [makePendingPhoto()]);

      const saved = await Storage.savePendingPhotosV3(expected);
      expect(saved).toEqual(expected);

      await Storage.clearPendingPhotosV3();
      const received = await Storage.loadPendingPhotosV3();
      expect(received).toEqual(new Map());
    });

    test("clear fails", async () => {
      const expected: PendingPhotosV3 = new Map<string, PendingPhotoV3[]>();
      expected.set("1", [makePendingPhoto()]);

      await Storage.savePendingPhotosV3(expected);
      let loaded = await Storage.loadPendingPhotosV3();
      expect(loaded).toEqual(expected);

      const expectedError = mockOneAsyncStorageFailure("removeItem");

      try {
        await Storage.clearPendingPhotosV3();
        throw new Error("clearPendingPhotos was expected to fail");
      } catch (error) {
        expect(error).toEqual(expectedError);
      }

      await Storage.clearPendingPhotosV3();
      loaded = await Storage.loadPendingPhotosV3();
      expect(loaded).toEqual(new Map());
    });
  });
});
