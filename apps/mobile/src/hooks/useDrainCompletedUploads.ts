import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import Logger from "@livingsnow/logger";
import { DrainOutcome, RecordManager } from "../lib/RecordManager";
import { PhotoManager } from "../lib/PhotoManager";

// Records and photos upload natively and finish while the app is suspended or not running.
// Merge their results into storage on launch and each time the app returns to the foreground;
// onDrained is told what changed. On launch, also move photos selected by earlier versions of the
// app out of the cache directory.
export function useDrainCompletedUploads(
  onDrained: (outcome: DrainOutcome) => void,
) {
  // the latest callback, without re-subscribing when it changes
  const onDrainedRef = useRef(onDrained);
  onDrainedRef.current = onDrained;

  useEffect(() => {
    const drain = () => {
      RecordManager.drainCompletedUploads()
        .then((outcome) => onDrainedRef.current(outcome))
        .catch((error) =>
          Logger.Error(`drainCompletedUploads failed: ${error}`),
        );
    };

    // these run one at a time, in this order
    PhotoManager.copySelectedToDocuments().catch((error) =>
      Logger.Error(`copySelectedToDocuments failed: ${error}`),
    );
    drain();

    let previousState = AppState.currentState;

    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState == "active" && previousState != "active") {
        drain();
      }

      previousState = nextState;
    });

    return () => subscription.remove();
  }, []);
}
