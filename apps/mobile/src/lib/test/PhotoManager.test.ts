import AsyncStorage from "@react-native-async-storage/async-storage";
import { PendingPhotoV3, SelectedPhoto } from "../../../types";
import * as Storage from "../Storage";
import {
  PhotoManager,
  UploadError,
  prepareSelectedForUpload,
  toPendingPhoto,
} from "../PhotoManager";

// Merging upload results (RecordManager.drainCompletedUploads) is tested in RecordManager.test.ts.

jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);

jest.mock("@livingsnow/network", () => ({
  RecordsApiV3: {
    postPhotoUrl: (recordId: string) =>
      `https://api.test/v3/records/${recordId}/photo`,
  },
}));

jest.mock("uuid", () => {
  let count = 0;
  return { v7: () => `request-${++count}` };
});

jest.mock("../../../modules/background-uploader", () => ({
  startUpload: jest.fn(),
}));

jest.mock("expo-file-system", () =>
  jest
    .requireActual("../../mocks/expoFileSystem.mock")
    .createExpoFileSystemMock(),
);

const uploader = jest.requireMock("../../../modules/background-uploader");
const { mockFiles } = jest.requireMock("expo-file-system");

const uploadsDir = "file:///documents/photo-uploads/";
const cachePhoto = (name: string) => `file:///cache/ImageManipulator/${name}`;

const selectedPhoto = (uri: string): SelectedPhoto =>
  ({ uri, width: 1024, height: 768 }) as SelectedPhoto;

async function savePending(cloudRecordId: string, photos: PendingPhotoV3[]) {
  await Storage.savePendingPhotosV3(new Map([[cloudRecordId, photos]]));
}

async function loadPending(cloudRecordId: string) {
  return (await Storage.loadPendingPhotosV3()).get(cloudRecordId);
}

let uploadCount: number;

beforeEach(async () => {
  await AsyncStorage.clear();
  mockFiles.clear();
  jest.clearAllMocks();

  uploadCount = 0;
  uploader.startUpload.mockImplementation(() =>
    Promise.resolve(`upload-${++uploadCount}`),
  );
});

describe("addSelected", () => {
  test("copies photos into documents, named by their new Request-Id, and returns the copies", async () => {
    mockFiles.add(cachePhoto("a.jpg"));

    const saved = await PhotoManager.addSelected("local-1", [
      selectedPhoto(cachePhoto("a.jpg")),
    ]);

    expect(saved).toHaveLength(1);
    expect(saved[0].requestId).toBeDefined();
    expect(saved[0].uri).toEqual(`${uploadsDir}${saved[0].requestId}.jpg`);
    expect(mockFiles.has(saved[0].uri)).toBe(true);
    expect(mockFiles.has(cachePhoto("a.jpg"))).toBe(true);
    expect(await PhotoManager.getSelected("local-1")).toEqual(saved);
  });

  test("a new pick deletes the copies of photos it drops and keeps the rest", async () => {
    mockFiles.add(cachePhoto("a.jpg"));
    mockFiles.add(cachePhoto("b.jpg"));
    mockFiles.add(cachePhoto("c.jpg"));
    const [a, b] = await PhotoManager.addSelected("local-1", [
      selectedPhoto(cachePhoto("a.jpg")),
      selectedPhoto(cachePhoto("b.jpg")),
    ]);

    const saved = await PhotoManager.addSelected("local-1", [
      a,
      selectedPhoto(cachePhoto("c.jpg")),
    ]);

    expect(saved[0]).toEqual(a);
    expect(mockFiles.has(a.uri)).toBe(true);
    expect(mockFiles.has(b.uri)).toBe(false);
    expect(mockFiles.has(saved[1].uri)).toBe(true);
  });

  test("a photo picked again keeps its Request-Id and upload even if the picker drops them", async () => {
    mockFiles.add(cachePhoto("a.jpg"));
    const [a] = await PhotoManager.addSelected("local-1", [
      selectedPhoto(cachePhoto("a.jpg")),
    ]);
    await Storage.saveSelectedPhotos(
      new Map([["local-1", [{ ...a, uploadId: "photo-upload-a" }]]]),
    );

    const [again] = await PhotoManager.addSelected("local-1", [
      selectedPhoto(a.uri),
    ]);

    expect(again.requestId).toEqual(a.requestId);
    expect(again.uploadId).toEqual("photo-upload-a");
  });

  test("a failed copy rejects, leaves no copies and keeps the earlier selection", async () => {
    mockFiles.add(cachePhoto("a.jpg"));
    mockFiles.add(cachePhoto("b.jpg"));
    const earlier = await PhotoManager.addSelected("local-1", [
      selectedPhoto(cachePhoto("a.jpg")),
    ]);
    const filesBefore = [...mockFiles];

    await expect(
      PhotoManager.addSelected("local-1", [
        selectedPhoto(cachePhoto("b.jpg")),
        selectedPhoto(cachePhoto("missing.jpg")),
      ]),
    ).rejects.toThrow();

    expect([...mockFiles]).toEqual(filesBefore);
    expect(await PhotoManager.getSelected("local-1")).toEqual(earlier);
  });
});

describe("deleteSelected", () => {
  test("removes the record's selection and its copies only", async () => {
    mockFiles.add(cachePhoto("a.jpg"));
    mockFiles.add(cachePhoto("b.jpg"));
    const [a] = await PhotoManager.addSelected("local-1", [
      selectedPhoto(cachePhoto("a.jpg")),
    ]);
    const [b] = await PhotoManager.addSelected("local-2", [
      selectedPhoto(cachePhoto("b.jpg")),
    ]);

    await PhotoManager.deleteSelected("local-1");

    expect(await PhotoManager.getSelected("local-1")).toBeUndefined();
    expect(mockFiles.has(a.uri)).toBe(false);
    expect(mockFiles.has(cachePhoto("a.jpg"))).toBe(true);
    expect(await PhotoManager.getSelected("local-2")).toEqual([b]);
    expect(mockFiles.has(b.uri)).toBe(true);
  });
});

describe("copySelectedToDocuments", () => {
  test("copies selections saved by earlier versions and leaves missing files alone", async () => {
    mockFiles.add(cachePhoto("old.jpg"));
    await Storage.saveSelectedPhotos(
      new Map([
        [
          "local-1",
          [
            selectedPhoto(cachePhoto("old.jpg")),
            selectedPhoto(cachePhoto("gone.jpg")),
          ],
        ],
      ]),
    );

    await PhotoManager.copySelectedToDocuments();

    const [copied, missing] = (await PhotoManager.getSelected("local-1"))!;
    expect(copied.uri).toEqual(`${uploadsDir}${copied.requestId}.jpg`);
    expect(mockFiles.has(copied.uri)).toBe(true);
    expect(missing.uri).toEqual(cachePhoto("gone.jpg"));
  });
});

describe("prepareSelectedForUpload", () => {
  test("drops missing photos, copies photos still in the cache, and clears earlier uploads", () => {
    const copied = `${uploadsDir}request-a.jpg`;
    mockFiles.add(copied);
    mockFiles.add(cachePhoto("old.jpg"));

    const prepared = prepareSelectedForUpload([
      { ...selectedPhoto(copied), requestId: "request-a", uploadId: "old" },
      selectedPhoto(cachePhoto("old.jpg")),
      selectedPhoto(cachePhoto("gone.jpg")),
    ]);

    expect(prepared).toHaveLength(2);
    expect(prepared[0]).toEqual({
      ...selectedPhoto(copied),
      requestId: "request-a",
    });
    expect(prepared[1].uri).toEqual(
      `${uploadsDir}${prepared[1].requestId}.jpg`,
    );
    expect(mockFiles.has(prepared[1].uri)).toBe(true);
  });
});

describe("toPendingPhoto", () => {
  test("a photo started by its record's upload counts that upload", () => {
    expect(
      toPendingPhoto({
        ...selectedPhoto("file:///a.jpg"),
        requestId: "request-a",
        uploadId: "photo-upload-a",
      }),
    ).toEqual({
      ...selectedPhoto("file:///a.jpg"),
      requestId: "request-a",
      uploadId: "photo-upload-a",
      attempts: 1,
    });
  });

  test("a photo never started is not counted", () => {
    const pending = toPendingPhoto(selectedPhoto("file:///a.jpg"));

    expect(pending.requestId).toBeDefined();
    expect(pending.uploadId).toBeUndefined();
    expect(pending.attempts).toBeUndefined();
  });
});

describe("uploadSelectedV3", () => {
  test("promotes the copied selection to pending and queues it with each photo's Request-Id", async () => {
    mockFiles.add(cachePhoto("a.jpg"));
    mockFiles.add(cachePhoto("b.jpg"));
    const selected = await PhotoManager.addSelected("local-1", [
      selectedPhoto(cachePhoto("a.jpg")),
      selectedPhoto(cachePhoto("b.jpg")),
    ]);

    await PhotoManager.uploadSelectedV3("local-1", "cloud-1");

    const pending = await loadPending("cloud-1");
    expect(pending).toHaveLength(2);

    pending!.forEach((photo, i) => {
      expect(photo.uri).toEqual(selected[i].uri);
      expect(photo.requestId).toEqual(selected[i].requestId);
      expect(mockFiles.has(photo.uri)).toBe(true);
      expect(photo.uploadId).toEqual(`upload-${i + 1}`);
      expect(photo.attempts).toEqual(1);
      expect(uploader.startUpload).toHaveBeenNthCalledWith(
        i + 1,
        photo.uri,
        "https://api.test/v3/records/cloud-1/photo",
        { "Content-Type": "image/jpeg", "Request-Id": selected[i].requestId },
      );
    });

    expect((await Storage.loadSelectedPhotos()).has("local-1")).toBe(false);
  });

  test("queues again a photo whose record upload was cancelled, with the same Request-Id", async () => {
    const copied = `${uploadsDir}request-a.jpg`;
    mockFiles.add(copied);
    await Storage.saveSelectedPhotos(
      new Map([
        [
          "local-1",
          [
            {
              ...selectedPhoto(copied),
              requestId: "request-a",
              uploadId: "photo-upload-of-cancelled-record",
            },
          ],
        ],
      ]),
    );

    await PhotoManager.uploadSelectedV3("local-1", "cloud-1");

    expect(await loadPending("cloud-1")).toEqual([
      {
        ...selectedPhoto(copied),
        requestId: "request-a",
        uploadId: "upload-1",
        attempts: 1,
      },
    ]);
  });

  test("a photo that cannot be queued stays pending and the call rejects", async () => {
    mockFiles.add(cachePhoto("a.jpg"));
    await PhotoManager.addSelected("local-1", [
      selectedPhoto(cachePhoto("a.jpg")),
    ]);
    uploader.startUpload.mockRejectedValueOnce(new Error("native failure"));

    await expect(
      PhotoManager.uploadSelectedV3("local-1", "cloud-1"),
    ).rejects.toBeInstanceOf(UploadError);

    const [photo] = (await loadPending("cloud-1"))!;
    expect(photo.uri.startsWith(uploadsDir)).toBe(true);
    expect(photo.uploadId).toBeUndefined();

    // retryPendingV3 queues it later
    await PhotoManager.retryPendingV3();

    const [retried] = (await loadPending("cloud-1"))!;
    expect(retried.uploadId).toEqual("upload-1");
    expect(retried.attempts).toEqual(1);
  });
});

describe("retryPendingV3", () => {
  test("copies and queues photos saved by earlier app versions, and drops those whose file is gone", async () => {
    mockFiles.add(cachePhoto("old.jpg"));
    await savePending("cloud-1", [
      {
        uri: cachePhoto("old.jpg"),
        width: 1,
        height: 1,
        requestId: "request-old",
      },
      {
        uri: cachePhoto("gone.jpg"),
        width: 1,
        height: 1,
        requestId: "request-gone",
      },
    ]);

    await PhotoManager.retryPendingV3();

    expect(await loadPending("cloud-1")).toEqual([
      {
        uri: `${uploadsDir}request-old.jpg`,
        width: 1,
        height: 1,
        requestId: "request-old",
        uploadId: "upload-1",
        attempts: 1,
      },
    ]);
  });

  test("leaves photos with an upload in flight alone", async () => {
    const photo: PendingPhotoV3 = {
      uri: `${uploadsDir}request-a.jpg`,
      width: 1,
      height: 1,
      requestId: "request-a",
      uploadId: "upload-a",
      attempts: 1,
    };
    await savePending("cloud-1", [photo]);

    await PhotoManager.retryPendingV3();

    expect(uploader.startUpload).not.toHaveBeenCalled();
    expect(await loadPending("cloud-1")).toEqual([photo]);
  });
});
