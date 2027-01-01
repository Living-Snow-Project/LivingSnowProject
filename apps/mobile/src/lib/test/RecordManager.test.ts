import AsyncStorage from "@react-native-async-storage/async-storage";
import { AlgaeRecordV3, makeExampleRecord } from "@livingsnow/record";
import { PendingPhotoV3, SelectedPhoto } from "../../../types";
import * as Storage from "../Storage";
import { MAX_RECORD_UPLOAD_ATTEMPTS, RecordManager } from "../RecordManager";
import {
  MAX_PHOTO_UPLOAD_ATTEMPTS,
  PhotoManager,
  UploadError,
} from "../PhotoManager";
import { Errors, Notifications } from "../../constants/Strings";

jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);

jest.mock("@livingsnow/network", () => ({
  RecordsApiV3: {
    postUrl: "https://api.test/v3/records",
    postPhotoUrl: (recordId: string) =>
      `https://api.test/v3/records/${recordId}/photo`,
    postBody: (record: object) => JSON.stringify({ ...record, id: 0 }),
    postHeaders: (requestId: string) => ({
      "Content-Type": "application/json",
      "Request-Id": requestId,
    }),
    post: jest.fn(),
  },
}));

jest.mock("uuid", () => {
  let count = 0;
  return { v7: () => `request-${++count}` };
});

jest.mock("../../../modules/background-uploader", () => ({
  startUpload: jest.fn(),
  startRecordUpload: jest.fn(),
  cancelUpload: jest.fn(),
  getCompletedUploads: jest.fn(),
  acknowledgeUploads: jest.fn(),
}));

jest.mock("expo-file-system", () =>
  jest
    .requireActual("../../mocks/expoFileSystem.mock")
    .createExpoFileSystemMock(),
);

const api = jest.requireMock("@livingsnow/network").RecordsApiV3;
const uploader = jest.requireMock("../../../modules/background-uploader");
const { mockFiles, mockContents } = jest.requireMock("expo-file-system");

const recordsUrl = "https://api.test/v3/records";
const photoUrl = (cloudRecordId: string) =>
  `https://api.test/v3/records/${cloudRecordId}/photo`;
const uploadsDir = "file:///documents/photo-uploads/";
const recordFile = (requestId: string) =>
  `file:///documents/record-uploads/${requestId}.json`;
const cachePhoto = (name: string) => `file:///cache/ImageManipulator/${name}`;

const record = (id = "local-1") =>
  makeExampleRecord("Sighting", id) as unknown as AlgaeRecordV3;

const selectedPhoto = (uri: string): SelectedPhoto =>
  ({ uri, width: 1024, height: 768 }) as SelectedPhoto;

const photoHeaders = (requestId?: string) => ({
  "Content-Type": "image/jpeg",
  "Request-Id": requestId,
});

const recordSuccess = (
  uploadId: string,
  requestId: string,
  responseId: string,
) => ({
  uploadId,
  fileUri: recordFile(requestId),
  url: recordsUrl,
  status: "success",
  httpStatus: 201,
  responseId,
  completedAt: 1,
});

const recordError = (
  uploadId: string,
  requestId: string,
  httpStatus?: number,
) => ({
  uploadId,
  fileUri: recordFile(requestId),
  url: recordsUrl,
  status: "error",
  httpStatus,
  error: httpStatus ? `HTTP ${httpStatus}` : "The network connection was lost.",
  completedAt: 1,
});

const photoSuccess = (uploadId: string, fileUri: string) => ({
  uploadId,
  fileUri,
  url: photoUrl("cloud-1"),
  status: "success",
  httpStatus: 200,
  completedAt: 2,
});

const photoHttpError = (
  uploadId: string,
  fileUri: string,
  httpStatus: number,
) => ({
  uploadId,
  fileUri,
  url: photoUrl("cloud-1"),
  status: "error",
  httpStatus,
  error: `HTTP ${httpStatus}`,
  completedAt: 2,
});

async function selectPhotos(recordId: string, names: string[]) {
  names.forEach((name) => mockFiles.add(cachePhoto(name)));
  return PhotoManager.addSelected(
    recordId,
    names.map((name) => selectedPhoto(cachePhoto(name))),
  );
}

// The record cannot be posted (offline), so it is saved and queued natively.
async function submitOffline(recordId = "local-1", photoNames: string[] = []) {
  const selected =
    photoNames.length > 0 ? await selectPhotos(recordId, photoNames) : [];

  await expect(
    RecordManager.uploadV3(record(recordId), `rec-${recordId}`),
  ).rejects.toBeInstanceOf(UploadError);

  return selected;
}

async function savePendingPhotos(
  cloudRecordId: string,
  photos: PendingPhotoV3[],
) {
  await Storage.savePendingPhotosV3(new Map([[cloudRecordId, photos]]));
}

async function loadPendingPhotos(cloudRecordId: string) {
  return (await Storage.loadPendingPhotosV3()).get(cloudRecordId);
}

let uploadCount: number;
let recordUploadCount: number;

beforeEach(async () => {
  await AsyncStorage.clear();
  mockFiles.clear();
  mockContents.clear();
  jest.clearAllMocks();
  jest.restoreAllMocks();

  uploadCount = 0;
  recordUploadCount = 0;

  uploader.startUpload.mockImplementation(() =>
    Promise.resolve(`upload-${++uploadCount}`),
  );
  uploader.startRecordUpload.mockImplementation(
    (options: { photos: unknown[] }) => {
      const n = ++recordUploadCount;
      return Promise.resolve({
        uploadId: `record-upload-${n}`,
        photoUploadIds: options.photos.map(
          (_, index) => `record-upload-${n}-photo-${index}`,
        ),
      });
    },
  );
  uploader.cancelUpload.mockResolvedValue(undefined);
  uploader.getCompletedUploads.mockResolvedValue([]);
  uploader.acknowledgeUploads.mockResolvedValue(undefined);

  // offline unless a test says otherwise
  api.post.mockRejectedValue("post failed: Network request failed");
});

describe("uploadV3", () => {
  test("online: posts the record and queues its photos", async () => {
    api.post.mockResolvedValue({ ...record(), id: "cloud-1" });
    const [a] = await selectPhotos("local-1", ["a.jpg"]);

    await expect(RecordManager.uploadV3(record(), "rec-1")).resolves.toEqual({
      ...record(),
      id: "cloud-1",
    });

    expect(api.post).toHaveBeenCalledWith(record(), "rec-1");
    expect(uploader.startRecordUpload).not.toHaveBeenCalled();
    expect(uploader.startUpload).toHaveBeenCalledWith(
      a.uri,
      photoUrl("cloud-1"),
      photoHeaders(a.requestId),
    );
    expect(await Storage.loadPendingRecordsV3()).toEqual([]);
  });

  test("offline: saves the record and queues it natively with its photos", async () => {
    const selected = await selectPhotos("local-1", ["a.jpg", "b.jpg"]);

    await expect(RecordManager.uploadV3(record(), "rec-1")).rejects.toEqual(
      expect.objectContaining({
        errorInfo: {
          id: "local-1",
          title: Notifications.uploadRecordFailed.title,
          message: Notifications.uploadRecordFailed.message,
        },
      }),
    );

    expect(uploader.startRecordUpload).toHaveBeenCalledWith({
      fileUri: recordFile("rec-1"),
      url: recordsUrl,
      headers: { "Content-Type": "application/json", "Request-Id": "rec-1" },
      responseIdField: "id",
      photoUrlTemplate: photoUrl("{id}"),
      photos: selected.map((photo) => ({
        fileUri: photo.uri,
        headers: photoHeaders(photo.requestId),
      })),
    });
    // the server's view of the record: no fields the app keeps for itself
    expect(mockContents.get(recordFile("rec-1"))).toEqual(
      JSON.stringify({ ...record(), id: 0 }),
    );
    expect(await Storage.loadPendingRecordsV3()).toEqual([
      {
        ...record(),
        requestId: "rec-1",
        uploadId: "record-upload-1",
        attempts: 1,
      },
    ]);
    expect(await PhotoManager.getSelected("local-1")).toEqual(
      selected.map((photo, index) => ({
        ...photo,
        uploadId: `record-upload-1-photo-${index}`,
      })),
    );
  });

  test("offline: the record's file is complete before its upload starts", async () => {
    let contentsAtStart: string | undefined;
    uploader.startRecordUpload.mockImplementationOnce(
      (options: { fileUri: string }) => {
        contentsAtStart = mockContents.get(options.fileUri);
        return Promise.resolve({ uploadId: "upload-1", photoUploadIds: [] });
      },
    );

    await submitOffline();

    expect(JSON.parse(contentsAtStart ?? "null")).toMatchObject({
      type: "Sighting",
      name: "test name",
    });
  });

  test("offline: leaves out photos whose file is gone", async () => {
    const [a, b] = await selectPhotos("local-1", ["a.jpg", "b.jpg"]);
    mockFiles.delete(b.uri);

    await submitOffline("local-1");

    expect(uploader.startRecordUpload.mock.calls[0][0].photos).toEqual([
      { fileUri: a.uri, headers: photoHeaders(a.requestId) },
    ]);
    expect(await PhotoManager.getSelected("local-1")).toEqual([
      { ...a, uploadId: "record-upload-1-photo-0" },
    ]);
  });

  test("offline: if the upload cannot be queued, the record stays pending and the next drain queues it", async () => {
    uploader.startRecordUpload.mockRejectedValueOnce(
      new Error("native failure"),
    );

    await submitOffline("local-1");

    expect(await Storage.loadPendingRecordsV3()).toEqual([
      { ...record(), requestId: "rec-local-1" },
    ]);

    await RecordManager.drainCompletedUploads();

    expect(uploader.startRecordUpload).toHaveBeenCalledTimes(2);
    expect(await Storage.loadPendingRecordsV3()).toEqual([
      {
        ...record(),
        requestId: "rec-local-1",
        uploadId: "record-upload-1",
        attempts: 1,
      },
    ]);
  });
});

describe("drainCompletedUploads: records", () => {
  test("an uploaded record leaves the pending records; its photos become pending under its new id, keeping their uploads", async () => {
    const selected = await submitOffline("local-1", ["a.jpg", "b.jpg"]);
    uploader.getCompletedUploads.mockResolvedValue([
      recordSuccess("record-upload-1", "rec-local-1", "cloud-9"),
    ]);

    await expect(RecordManager.drainCompletedUploads()).resolves.toEqual({
      recordsChanged: true,
      recordsUploaded: true,
    });

    expect(await Storage.loadPendingRecordsV3()).toEqual([]);
    expect(await PhotoManager.getSelected("local-1")).toBeUndefined();
    expect(await loadPendingPhotos("cloud-9")).toEqual(
      selected.map((photo, index) => ({
        ...photo,
        uploadId: `record-upload-1-photo-${index}`,
        attempts: 1,
      })),
    );
    expect(uploader.startUpload).not.toHaveBeenCalled();
    expect(mockFiles.has(recordFile("rec-local-1"))).toBe(false);
    expect(uploader.acknowledgeUploads).toHaveBeenCalledWith([
      "record-upload-1",
    ]);
  });

  test("results of its photos that finished too are merged in the same pass", async () => {
    const [a, b] = await submitOffline("local-1", ["a.jpg", "b.jpg"]);
    uploader.getCompletedUploads.mockResolvedValue([
      recordSuccess("record-upload-1", "rec-local-1", "cloud-9"),
      photoSuccess("record-upload-1-photo-0", a.uri),
    ]);

    await RecordManager.drainCompletedUploads();

    expect(await loadPendingPhotos("cloud-9")).toEqual([
      { ...b, uploadId: "record-upload-1-photo-1", attempts: 1 },
    ]);
    expect(mockFiles.has(a.uri)).toBe(false);
  });

  test.each([400, 409, 500, 503])(
    "HTTP %i queues the record again with the same Request-Ids",
    async (httpStatus) => {
      await submitOffline("local-1", ["a.jpg"]);
      uploader.getCompletedUploads.mockResolvedValue([
        recordError("record-upload-1", "rec-local-1", httpStatus),
      ]);

      await expect(RecordManager.drainCompletedUploads()).resolves.toEqual({
        recordsChanged: true,
        recordsUploaded: false,
      });

      const [first, second] = uploader.startRecordUpload.mock.calls.map(
        (call: unknown[]) => call[0],
      );
      expect(second).toEqual(first);
      expect((await Storage.loadPendingRecordsV3())[0]).toEqual(
        expect.objectContaining({
          requestId: "rec-local-1",
          uploadId: "record-upload-2",
          attempts: 2,
        }),
      );
    },
  );

  test("an HTTP error after the last attempt leaves the record pending without an upload", async () => {
    await Storage.writePendingRecordsV3([
      {
        ...record(),
        requestId: "rec-1",
        uploadId: "record-upload-x",
        attempts: MAX_RECORD_UPLOAD_ATTEMPTS,
      },
    ]);
    uploader.getCompletedUploads.mockResolvedValue([
      recordError("record-upload-x", "rec-1", 500),
    ]);

    await RecordManager.drainCompletedUploads();
    uploader.getCompletedUploads.mockResolvedValue([]);
    await RecordManager.drainCompletedUploads();

    expect(uploader.startRecordUpload).not.toHaveBeenCalled();
    expect(await Storage.loadPendingRecordsV3()).toEqual([
      { ...record(), requestId: "rec-1", attempts: MAX_RECORD_UPLOAD_ATTEMPTS },
    ]);
  });

  test("a failure without an HTTP response is not retried automatically", async () => {
    await submitOffline("local-1");
    uploader.getCompletedUploads.mockResolvedValue([
      recordError("record-upload-1", "rec-local-1"),
    ]);

    await RecordManager.drainCompletedUploads();
    uploader.getCompletedUploads.mockResolvedValue([]);
    await RecordManager.drainCompletedUploads();

    expect(uploader.startRecordUpload).toHaveBeenCalledTimes(1);
    expect(await Storage.loadPendingRecordsV3()).toEqual([
      { ...record(), requestId: "rec-local-1", attempts: 1 },
    ]);
  });

  test("queues a record saved by an earlier version of the app, copying its photos", async () => {
    mockFiles.add(cachePhoto("old.jpg"));
    await Storage.writePendingRecordsV3([
      { ...record(), requestId: "rec-old" },
    ]);
    await Storage.saveSelectedPhotos(
      new Map([["local-1", [selectedPhoto(cachePhoto("old.jpg"))]]]),
    );

    await expect(RecordManager.drainCompletedUploads()).resolves.toEqual({
      recordsChanged: false,
      recordsUploaded: false,
    });

    const [photo] = (await PhotoManager.getSelected("local-1"))!;
    expect(photo.uri).toEqual(`${uploadsDir}${photo.requestId}.jpg`);
    expect(uploader.startRecordUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        fileUri: recordFile("rec-old"),
        photos: [
          { fileUri: photo.uri, headers: photoHeaders(photo.requestId) },
        ],
      }),
    );
    expect((await Storage.loadPendingRecordsV3())[0].uploadId).toEqual(
      "record-upload-1",
    );
  });

  test("acknowledges results only after storage is saved", async () => {
    await submitOffline("local-1");
    uploader.getCompletedUploads.mockResolvedValue([
      recordSuccess("record-upload-1", "rec-local-1", "cloud-9"),
    ]);
    const savedWhenAcknowledged: unknown[] = [];
    uploader.acknowledgeUploads.mockImplementation(async () => {
      savedWhenAcknowledged.push(await Storage.loadPendingRecordsV3());
    });

    await RecordManager.drainCompletedUploads();

    expect(savedWhenAcknowledged).toEqual([[]]);
  });

  test("does not acknowledge results when storage cannot be saved", async () => {
    await submitOffline("local-1");
    const before = await Storage.loadPendingRecordsV3();
    uploader.getCompletedUploads.mockResolvedValue([
      recordSuccess("record-upload-1", "rec-local-1", "cloud-9"),
    ]);
    jest
      .spyOn(AsyncStorage, "setItem")
      .mockRejectedValueOnce(new Error("disk full"));

    await expect(RecordManager.drainCompletedUploads()).rejects.toThrow(
      "disk full",
    );

    expect(uploader.acknowledgeUploads).not.toHaveBeenCalled();
    expect(await Storage.loadPendingRecordsV3()).toEqual(before);
  });

  test("results delivered again (the app stopped before acknowledging) change nothing", async () => {
    await submitOffline("local-1", ["a.jpg"]);
    uploader.getCompletedUploads.mockResolvedValue([
      recordSuccess("record-upload-1", "rec-local-1", "cloud-9"),
    ]);

    await RecordManager.drainCompletedUploads();
    const afterFirst = await Storage.loadPendingPhotosV3();

    await expect(RecordManager.drainCompletedUploads()).resolves.toEqual({
      recordsChanged: false,
      recordsUploaded: false,
    });

    expect(await Storage.loadPendingPhotosV3()).toEqual(afterFirst);
    expect(uploader.startRecordUpload).toHaveBeenCalledTimes(1);
    expect(uploader.startUpload).not.toHaveBeenCalled();
  });

  test("the result of a deleted record's upload that finished anyway is acknowledged and ignored", async () => {
    await submitOffline("local-1");
    await RecordManager.deletePendingV3("local-1");
    uploader.getCompletedUploads.mockResolvedValue([
      recordSuccess("record-upload-1", "rec-local-1", "cloud-9"),
    ]);

    await expect(RecordManager.drainCompletedUploads()).resolves.toEqual({
      recordsChanged: false,
      recordsUploaded: false,
    });

    expect(uploader.acknowledgeUploads).toHaveBeenCalledWith([
      "record-upload-1",
    ]);
    expect((await Storage.loadPendingPhotosV3()).size).toEqual(0);
  });
});

describe("drainCompletedUploads: photos", () => {
  const uri = `${uploadsDir}request-a.jpg`;
  const inFlight: PendingPhotoV3 = {
    uri,
    width: 1,
    height: 1,
    requestId: "request-a",
    uploadId: "upload-a",
    attempts: 1,
  };

  test("success removes the photo, its record entry and its copy", async () => {
    mockFiles.add(uri);
    await savePendingPhotos("cloud-1", [inFlight]);
    uploader.getCompletedUploads.mockResolvedValue([
      photoSuccess("upload-a", uri),
    ]);

    await RecordManager.drainCompletedUploads();

    expect((await Storage.loadPendingPhotosV3()).size).toEqual(0);
    expect(mockFiles.has(uri)).toBe(false);
  });

  test.each([400, 404, 500, 503])(
    "HTTP %i queues the same photo again with the same Request-Id",
    async (httpStatus) => {
      await savePendingPhotos("cloud-1", [inFlight]);
      uploader.getCompletedUploads.mockResolvedValue([
        photoHttpError("upload-a", uri, httpStatus),
      ]);

      await RecordManager.drainCompletedUploads();

      expect(uploader.startUpload).toHaveBeenCalledWith(
        uri,
        photoUrl("cloud-1"),
        photoHeaders("request-a"),
      );
      expect(await loadPendingPhotos("cloud-1")).toEqual([
        { ...inFlight, uploadId: "upload-1", attempts: 2 },
      ]);
    },
  );

  test("an HTTP error after the last attempt leaves the photo pending without queuing it", async () => {
    await savePendingPhotos("cloud-1", [
      { ...inFlight, attempts: MAX_PHOTO_UPLOAD_ATTEMPTS },
    ]);
    uploader.getCompletedUploads.mockResolvedValue([
      photoHttpError("upload-a", uri, 500),
    ]);

    await RecordManager.drainCompletedUploads();

    expect(uploader.startUpload).not.toHaveBeenCalled();
    const [photo] = (await loadPendingPhotos("cloud-1"))!;
    expect(photo.uploadId).toBeUndefined();
    expect(photo.attempts).toEqual(MAX_PHOTO_UPLOAD_ATTEMPTS);
  });

  test("a failure without an HTTP response is not retried, here or by PhotoManager.retryPendingV3", async () => {
    mockFiles.add(uri);
    await savePendingPhotos("cloud-1", [inFlight]);
    uploader.getCompletedUploads.mockResolvedValue([
      {
        uploadId: "upload-a",
        fileUri: uri,
        url: photoUrl("cloud-1"),
        status: "error",
        error: "The request timed out.",
        completedAt: 1,
      },
    ]);

    await RecordManager.drainCompletedUploads();
    await PhotoManager.retryPendingV3();

    expect(uploader.startUpload).not.toHaveBeenCalled();
    const [photo] = (await loadPendingPhotos("cloud-1"))!;
    expect(photo.uploadId).toBeUndefined();
    expect(mockFiles.has(uri)).toBe(true);
  });

  test("matches by file uri when the app stopped before saving the uploadId", async () => {
    await savePendingPhotos("cloud-1", [
      { uri, width: 1, height: 1, requestId: "request-a" },
    ]);
    uploader.getCompletedUploads.mockResolvedValue([
      photoSuccess("upload-lost", uri),
    ]);

    await RecordManager.drainCompletedUploads();

    expect(await loadPendingPhotos("cloud-1")).toBeUndefined();
    expect(uploader.startUpload).not.toHaveBeenCalled();
  });

  test("queues pending photos that were never queued", async () => {
    mockFiles.add(uri);
    await savePendingPhotos("cloud-1", [
      { uri, width: 1, height: 1, requestId: "request-a" },
    ]);

    await RecordManager.drainCompletedUploads();

    expect(uploader.startUpload).toHaveBeenCalledWith(
      uri,
      photoUrl("cloud-1"),
      photoHeaders("request-a"),
    );
    expect(await loadPendingPhotos("cloud-1")).toEqual([
      {
        uri,
        width: 1,
        height: 1,
        requestId: "request-a",
        uploadId: "upload-1",
        attempts: 1,
      },
    ]);
  });

  test("ignores results that match no pending record or photo", async () => {
    await savePendingPhotos("cloud-1", [inFlight]);
    uploader.getCompletedUploads.mockResolvedValue([
      photoSuccess("upload-unknown", `${uploadsDir}other.jpg`),
    ]);

    await RecordManager.drainCompletedUploads();

    expect(await loadPendingPhotos("cloud-1")).toEqual([inFlight]);
    expect(uploader.acknowledgeUploads).toHaveBeenCalledWith([
      "upload-unknown",
    ]);
  });

  test("acknowledges every result, matched or not, after the map is saved", async () => {
    await savePendingPhotos("cloud-1", [inFlight]);
    uploader.getCompletedUploads.mockResolvedValue([
      photoSuccess("upload-a", uri),
      photoSuccess("upload-unknown", `${uploadsDir}other.jpg`),
    ]);
    const savedWhenAcknowledged: unknown[] = [];
    uploader.acknowledgeUploads.mockImplementation(async () => {
      savedWhenAcknowledged.push(await loadPendingPhotos("cloud-1"));
    });

    await RecordManager.drainCompletedUploads();

    expect(uploader.acknowledgeUploads).toHaveBeenCalledWith([
      "upload-a",
      "upload-unknown",
    ]);
    expect(savedWhenAcknowledged).toEqual([undefined]);
  });

  test("does not acknowledge results when the map cannot be saved", async () => {
    await savePendingPhotos("cloud-1", [inFlight]);
    uploader.getCompletedUploads.mockResolvedValue([
      photoSuccess("upload-a", uri),
    ]);
    jest
      .spyOn(AsyncStorage, "setItem")
      .mockRejectedValueOnce(new Error("disk full"));

    await expect(RecordManager.drainCompletedUploads()).rejects.toThrow(
      "disk full",
    );

    expect(uploader.acknowledgeUploads).not.toHaveBeenCalled();
    expect(await loadPendingPhotos("cloud-1")).toEqual([inFlight]);
  });

  test("results delivered again (app stopped before acknowledging) change nothing", async () => {
    const other = `${uploadsDir}request-b.jpg`;
    mockFiles.add(uri);
    await savePendingPhotos("cloud-1", [
      inFlight,
      { ...inFlight, uri: other, requestId: "request-b", uploadId: "upload-b" },
    ]);
    uploader.getCompletedUploads.mockResolvedValue([
      photoSuccess("upload-a", uri),
      photoHttpError("upload-b", other, 503),
    ]);

    await RecordManager.drainCompletedUploads();
    const afterFirst = await loadPendingPhotos("cloud-1");
    await RecordManager.drainCompletedUploads();

    expect(uploader.startUpload).toHaveBeenCalledTimes(1);
    expect(await loadPendingPhotos("cloud-1")).toEqual(afterFirst);
    expect(afterFirst).toEqual([
      {
        ...inFlight,
        uri: other,
        requestId: "request-b",
        uploadId: "upload-1",
        attempts: 2,
      },
    ]);
  });

  test("does not lose changes made by an upload that runs at the same time", async () => {
    await savePendingPhotos("cloud-1", [inFlight]);
    uploader.getCompletedUploads.mockResolvedValue([
      photoSuccess("upload-a", uri),
    ]);
    await selectPhotos("local-2", ["b.jpg"]);

    await Promise.all([
      RecordManager.drainCompletedUploads(),
      PhotoManager.uploadSelectedV3("local-2", "cloud-2"),
    ]);

    const all = await Storage.loadPendingPhotosV3();
    expect(all.has("cloud-1")).toBe(false);
    expect(all.get("cloud-2")).toHaveLength(1);
  });
});

describe("retryPendingV3", () => {
  const takeOverQueued = { takeOverQueued: true };

  test("an automatic retry leaves a queued record to its native upload", async () => {
    await submitOffline("local-1", ["a.jpg"]);
    api.post.mockClear();
    const before = await Storage.loadPendingRecordsV3();

    const [pending] = await RecordManager.retryPendingV3();

    expect(uploader.cancelUpload).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
    expect(uploader.startRecordUpload).toHaveBeenCalledTimes(1);
    expect(await Storage.loadPendingRecordsV3()).toEqual(before);
    expect(pending.record.id).toEqual("local-1");
  });

  test("an automatic retry posts a record that is not queued, and if that fails queues it without a new count of automatic retries", async () => {
    await submitOffline("local-1", ["a.jpg"]);
    uploader.getCompletedUploads.mockResolvedValueOnce([
      recordError("record-upload-1", "rec-local-1"),
    ]);
    await RecordManager.drainCompletedUploads();
    api.post.mockClear();

    const [pending] = await RecordManager.retryPendingV3();

    expect(uploader.cancelUpload).not.toHaveBeenCalled();
    expect(api.post).toHaveBeenCalledWith(record(), "rec-local-1");
    expect(uploader.startRecordUpload).toHaveBeenCalledTimes(2);
    expect(pending.record).toEqual(
      expect.objectContaining({ uploadId: "record-upload-2", attempts: 2 }),
    );
  });

  test("pull to refresh takes over a queued record: cancels its upload, posts it, and queues its photos with the same Request-Ids", async () => {
    const [a] = await submitOffline("local-1", ["a.jpg"]);
    api.post.mockResolvedValue({ ...record(), id: "cloud-1" });

    await expect(RecordManager.retryPendingV3(takeOverQueued)).resolves.toEqual(
      [],
    );

    expect(uploader.cancelUpload).toHaveBeenCalledWith("record-upload-1");
    expect(api.post).toHaveBeenLastCalledWith(record(), "rec-local-1");
    expect(uploader.startUpload).toHaveBeenCalledWith(
      a.uri,
      photoUrl("cloud-1"),
      photoHeaders(a.requestId),
    );
    expect(await loadPendingPhotos("cloud-1")).toEqual([
      { ...a, uploadId: "upload-1", attempts: 1 },
    ]);
    expect(mockFiles.has(recordFile("rec-local-1"))).toBe(false);
  });

  test("pull to refresh: a record that still cannot be posted is queued natively again, with a new count of automatic retries", async () => {
    await submitOffline("local-1", ["a.jpg"]);
    const [stored] = await Storage.loadPendingRecordsV3();
    await Storage.writePendingRecordsV3([{ ...stored, attempts: 3 }]);

    const [pending] = await RecordManager.retryPendingV3(takeOverQueued);

    expect(uploader.cancelUpload).toHaveBeenCalledWith("record-upload-1");
    expect(uploader.startRecordUpload).toHaveBeenCalledTimes(2);
    expect(pending.record).toEqual(
      expect.objectContaining({ uploadId: "record-upload-2", attempts: 1 }),
    );
  });

  test("pull to refresh merges finished uploads first, so a record already uploaded is not posted again", async () => {
    await submitOffline("local-1");
    api.post.mockClear();
    uploader.getCompletedUploads.mockResolvedValue([
      recordSuccess("record-upload-1", "rec-local-1", "cloud-9"),
    ]);

    await expect(RecordManager.retryPendingV3(takeOverQueued)).resolves.toEqual(
      [],
    );

    expect(api.post).not.toHaveBeenCalled();
  });

  test("pull to refresh posts a record whose native upload got an HTTP error, without queuing it natively first", async () => {
    const [a] = await submitOffline("local-1", ["a.jpg"]);
    uploader.getCompletedUploads.mockResolvedValueOnce([
      recordError("record-upload-1", "rec-local-1", 500),
    ]);
    api.post.mockResolvedValue({ ...record(), id: "cloud-1" });

    await expect(RecordManager.retryPendingV3(takeOverQueued)).resolves.toEqual(
      [],
    );

    expect(uploader.startRecordUpload).toHaveBeenCalledTimes(1); // the offline submit
    expect(uploader.cancelUpload).not.toHaveBeenCalled();
    expect(api.post).toHaveBeenLastCalledWith(record(), "rec-local-1");
    expect(uploader.startUpload).toHaveBeenCalledWith(
      a.uri,
      photoUrl("cloud-1"),
      photoHeaders(a.requestId),
    );
  });

  test("pull to refresh: if that post fails too, the record is queued natively once, with a new count of automatic retries", async () => {
    await submitOffline("local-1", ["a.jpg"]);
    const [stored] = await Storage.loadPendingRecordsV3();
    await Storage.writePendingRecordsV3([{ ...stored, attempts: 3 }]);
    uploader.getCompletedUploads.mockResolvedValueOnce([
      recordError("record-upload-1", "rec-local-1", 500),
    ]);

    const [pending] = await RecordManager.retryPendingV3(takeOverQueued);

    expect(uploader.startRecordUpload).toHaveBeenCalledTimes(2);
    expect(pending.record).toEqual(
      expect.objectContaining({ uploadId: "record-upload-2", attempts: 1 }),
    );
  });
});

describe("updatePendingV3", () => {
  test("cancels the queued upload and queues the edited record with its current photos", async () => {
    await submitOffline("local-1", ["a.jpg"]);
    const [b] = await selectPhotos("local-1", ["b.jpg"]);

    await RecordManager.updatePendingV3({
      ...record(),
      notes: "edited",
      requestId: "rec-local-1",
      uploadId: "record-upload-1",
      attempts: 4,
    });

    expect(uploader.cancelUpload).toHaveBeenCalledWith("record-upload-1");
    expect(uploader.startRecordUpload).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fileUri: recordFile("rec-local-1"),
        headers: {
          "Content-Type": "application/json",
          "Request-Id": "rec-local-1",
        },
        photos: [{ fileUri: b.uri, headers: photoHeaders(b.requestId) }],
      }),
    );
    expect(
      JSON.parse(mockContents.get(recordFile("rec-local-1"))).notes,
    ).toEqual("edited");
    expect((await Storage.loadPendingRecordsV3())[0]).toEqual(
      expect.objectContaining({
        notes: "edited",
        uploadId: "record-upload-2",
        attempts: 1,
      }),
    );
  });

  test("rejects when the record is no longer pending", async () => {
    await expect(
      RecordManager.updatePendingV3({ ...record(), requestId: "rec-1" }),
    ).rejects.toEqual(Errors.recordNotFound);

    expect(uploader.startRecordUpload).not.toHaveBeenCalled();
  });
});

describe("deletePendingV3", () => {
  test("cancels the upload and removes the record, its upload file and its photos", async () => {
    const [a] = await submitOffline("local-1", ["a.jpg"]);

    await expect(RecordManager.deletePendingV3("local-1")).resolves.toEqual([]);

    expect(uploader.cancelUpload).toHaveBeenCalledWith("record-upload-1");
    expect(mockFiles.has(recordFile("rec-local-1"))).toBe(false);
    expect(mockFiles.has(a.uri)).toBe(false);
    expect(await PhotoManager.getSelected("local-1")).toBeUndefined();
  });
});
