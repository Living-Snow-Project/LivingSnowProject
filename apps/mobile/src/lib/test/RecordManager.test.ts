import {
  AlgaeRecordV3,
  makeExamplePhoto,
  makeExampleRecord,
} from "@livingsnow/record";
import { server } from "@livingsnow/network/mock/server";
import { SelectedPhoto } from "../../../types";
import * as Storage from "../Storage";
import { RecordManager } from "../RecordManager";
import { PhotoManager, UploadError } from "../PhotoManager";
import { Notifications } from "../../constants/Strings";

// Establish API mocking before all tests.
beforeAll(() => server.listen());

// Reset any request handlers that we may add during the tests,
// so they don't affect other tests.
afterEach(async () => {
  server.reset();
  await Storage.clearPendingRecordsV3();
  await Storage.clearPendingPhotosV3();
});

// Clean up after the tests are finished.
afterAll(() => server.close());

// each upload carries a requestId so the server can de-duplicate retried uploads
const requestIdFor = (record: AlgaeRecordV3) => `request-${record.id}`;
const upload = (record: AlgaeRecordV3) =>
  RecordManager.uploadV3(record, requestIdFor(record));

describe("RecordManager test suite", () => {
  const examplePhotos: SelectedPhoto[] = [
    makeExamplePhoto({ isLocal: true }),
  ] as SelectedPhoto[];

  test("upload succeeds", () => {
    const expected = makeExampleRecord("Sample");

    return upload(expected).then((received) => {
      expect(received.id).not.toEqual(expected.id);
      expect(received.type).toEqual(expected.type);
    });
  });

  test("upload with photos succeeds", async () => {
    const expected = makeExampleRecord("Sample");
    await PhotoManager.addSelected(expected.id, examplePhotos);

    return upload(expected).then((received) => {
      expect(received.id).not.toEqual(expected.id);
      expect(received.type).toEqual(expected.type);
    });
  });

  test("upload fails, record is saved", () => {
    server.postRecordInternalServerError();

    const expected = makeExampleRecord("Sample");

    return upload(expected)
      .then(() => {
        throw new Error("upload was expected to fail");
      })
      .catch(() =>
        Storage.loadPendingRecordsV3().then((received) => {
          expect(received[0]).toEqual({
            ...expected,
            requestId: requestIdFor(expected),
          });
          expect(received[0].type).toEqual(expected.type);
        }),
      );
  });

  test("upload with photos, uploading record succeeds but uploading photos fails, photos are saved", async () => {
    const expectedRecord = makeExampleRecord("Sample");
    const expectedPhotos = examplePhotos;
    await PhotoManager.addSelected(expectedRecord.id, examplePhotos);

    server.postPhotoInternalServerError();

    return upload(expectedRecord)
      .then(() => {
        throw new Error("upload was expected to fail");
      })
      .catch((error: UploadError) => {
        expect(error.errorInfo).toEqual({
          id: error.errorInfo.id,
          title: Notifications.uploadPhotoFailed.title,
          message: Notifications.uploadPhotoFailed.message,
        });

        return Storage.loadPendingPhotosV3().then((receivedPhotos) => {
          const pendingPhotos = receivedPhotos.get(error.errorInfo.id);

          if (!pendingPhotos) {
            throw new Error("Pending Photos were not saved");
          }

          expect(pendingPhotos[0].uri).toEqual(expectedPhotos[0].uri);
        });
      });
  });

  test("upload with photos, first photo uploads, remaining photos fails, photos are saved", async () => {
    const expectedRecord = makeExampleRecord("Sample");
    await PhotoManager.addSelected(expectedRecord.id, [
      examplePhotos[0],
      examplePhotos[0],
      examplePhotos[0],
    ]);

    server.postPhotoSuccessThenFailure();

    return upload(expectedRecord)
      .then(() => {
        throw new Error("upload was expected to fail");
      })
      .catch((error: UploadError) => {
        expect(error.errorInfo).toEqual({
          id: error.errorInfo.id,
          title: Notifications.uploadPhotosFailed.title,
          message: Notifications.uploadPhotosFailed.message,
        });

        return Storage.loadPendingPhotosV3().then((allPending) => {
          const pending = allPending.get(error.errorInfo.id);

          if (!pending) {
            throw new Error("2 photos are expected to be pending");
          }

          expect(pending.length).toEqual(2);
        });
      });
  });

  test("multiple uploads succeed", async () => {
    const expectedOne = makeExampleRecord("Sample", "123");
    const expectedTwo = makeExampleRecord("Sighting", "789");

    const receivedOne = await upload(expectedOne);
    const receivedTwo = await upload(expectedTwo);

    expect(receivedOne).toEqual({ ...expectedOne, id: "1" });
    expect(receivedTwo).toEqual({ ...expectedTwo, id: "2" });

    return Storage.loadPendingRecordsV3().then((received) => {
      expect(received.length).toEqual(0);
    });
  });

  test("multiple uploads succeed with photos", async () => {
    const expectedOne = makeExampleRecord("Sample", "123");
    await PhotoManager.addSelected(expectedOne.id, [
      examplePhotos[0],
      examplePhotos[0],
    ]);

    const expectedTwo = makeExampleRecord("Sighting", "789");
    await PhotoManager.addSelected(expectedTwo.id, examplePhotos);

    const receivedOne = await upload(expectedOne);
    const receivedTwo = await upload(expectedTwo);

    expect(receivedOne).toEqual({ ...expectedOne, id: "1" });
    expect(receivedTwo).toEqual({ ...expectedTwo, id: "2" });

    return Storage.loadPendingRecordsV3().then((received) => {
      expect(received.length).toEqual(0);

      return Storage.loadPendingPhotosV3().then((receivedPhotos) => {
        expect(receivedPhotos.size).toEqual(0);
      });
    });
  });

  test("multiple uploads fail, retryPending does not delete saved records", async () => {
    server.postRecordInternalServerError();

    const expectedOne = makeExampleRecord("Sample", "123");
    const expectedTwo = makeExampleRecord("Sighting", "987");

    try {
      await upload(expectedOne);
    } catch (error) {
      expect(error.errorInfo).toEqual({
        id: error.errorInfo.id,
        title: Notifications.uploadRecordFailed.title,
        message: Notifications.uploadRecordFailed.message,
      });
    }

    try {
      await upload(expectedTwo);
    } catch (error) {
      expect(error.errorInfo).toEqual({
        id: error.errorInfo.id,
        title: Notifications.uploadRecordFailed.title,
        message: Notifications.uploadRecordFailed.message,
      });
    }

    return RecordManager.retryPendingV3().then((received) => {
      expect(received[0]).toEqual({
        record: { ...expectedOne, requestId: requestIdFor(expectedOne) },
        requestId: requestIdFor(expectedOne),
        photos: undefined,
      });
      expect(received[1]).toEqual({
        record: { ...expectedTwo, requestId: requestIdFor(expectedTwo) },
        requestId: requestIdFor(expectedTwo),
        photos: undefined,
      });
    });
  });

  test("multiple uploads with photos fail, retryPending does not delete saved records with photos", async () => {
    server.postRecordInternalServerError();

    const expectedOne = makeExampleRecord("Sample", "123");
    await PhotoManager.addSelected(expectedOne.id, examplePhotos);

    const expectedTwo = makeExampleRecord("Sighting", "987");
    await PhotoManager.addSelected(expectedTwo.id, examplePhotos);

    try {
      await upload(expectedOne);
    } catch (error) {
      expect(error.errorInfo).toEqual({
        id: error.errorInfo.id,
        title: Notifications.uploadRecordFailed.title,
        message: Notifications.uploadRecordFailed.message,
      });
    }

    try {
      await upload(expectedTwo);
    } catch (error) {
      expect(error.errorInfo).toEqual({
        id: error.errorInfo.id,
        title: Notifications.uploadRecordFailed.title,
        message: Notifications.uploadRecordFailed.message,
      });
    }

    return RecordManager.retryPendingV3().then((received) => {
      expect(received.length).toEqual(2);
      expect(received[0]).toEqual({
        record: { ...expectedOne, requestId: requestIdFor(expectedOne) },
        requestId: requestIdFor(expectedOne),
        photos: examplePhotos,
      });
      expect(received[1]).toEqual({
        record: { ...expectedTwo, requestId: requestIdFor(expectedTwo) },
        requestId: requestIdFor(expectedTwo),
        photos: examplePhotos,
      });
    });
  });

  test("multiple uploads succeed, uploadPhotos fails, retryPending does not delete saved photos", async () => {
    server.postPhotoInternalServerError();

    const expectedOne = makeExampleRecord("Sample", "123");
    await PhotoManager.addSelected(expectedOne.id, examplePhotos);

    const expectedTwo = makeExampleRecord("Sighting", "987");
    await PhotoManager.addSelected(expectedTwo.id, examplePhotos);

    try {
      await upload(expectedOne);
      throw new Error("upload first record's photos was expected to fail");
    } catch (error) {
      expect(error.errorInfo).toEqual({
        id: error.errorInfo.id,
        title: Notifications.uploadPhotoFailed.title,
        message: Notifications.uploadPhotoFailed.message,
      });
    }

    return upload(expectedTwo)
      .then(() => {
        throw new Error("upload second record's photos was expected to fail");
      })
      .catch(async (error) => {
        expect(error.errorInfo).toEqual({
          id: error.errorInfo.id,
          title: Notifications.uploadPhotoFailed.title,
          message: Notifications.uploadPhotoFailed.message,
        });

        await RecordManager.retryPendingV3();

        return Storage.loadPendingPhotosV3().then((pendingPhotos) => {
          expect(pendingPhotos.size).toEqual(2);

          pendingPhotos.forEach((photos) => {
            expect(photos.length).toEqual(1);
          });
        });
      });
  });
});
