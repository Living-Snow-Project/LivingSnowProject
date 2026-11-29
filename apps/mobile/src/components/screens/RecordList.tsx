import React, { useMemo, useState } from "react";
import { useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "tamagui";
import { Alert, Pressable } from "react-native";
import { TimelineScreenNavigationProp } from "../../navigation/Routes";
import { Modal } from "../feedback";
import { Divider } from "../layout";
import { TimelineRow } from "./TimelineRow";
import { Labels, TestIds } from "../../constants";
import { useAlgaeRecordsContext } from "../../hooks/useAlgaeRecords";
import { productionExampleRecord } from "../../record/Record";
import { IAlgaeRecords, LocalAlgaeRecordV3 } from "../../../types/AlgaeRecords";

function ThreeDotsIcon() {
  const theme = useTheme();
  // use the theme text color so the icon is visible in dark mode
  return (
    <Ionicons
      name="ellipsis-horizontal-outline"
      size={22}
      color={theme.color.val}
    />
  );
}

function ExampleRecordList() {
  const { record, photos } = productionExampleRecord();
  const records = [
    <Divider
      key={Labels.TimelineScreen.ExampleRecords}
      text={Labels.TimelineScreen.ExampleRecords}
    />,
    <TimelineRow key="single_example" record={record} photos={photos} />,
  ];

  return (
    <>
      {records[0]}
      {records[1]}
    </>
  );
}

function useDownloadedRecordList() {
  const algaeRecords = useAlgaeRecordsContext();
  const records = algaeRecords.getDownloaded();
  const pendingLength = algaeRecords.getPending().length;

  const renderRecords = useMemo(() => {
    const result: React.JSX.Element[] = [];

    // "Downloaded Divider" is only useful if there are pending records
    if (pendingLength > 0) {
      result.push(
        <Divider
          key={Labels.TimelineScreen.DownloadedRecords}
          text={Labels.TimelineScreen.DownloadedRecords}
        />,
      );
    }

    records.forEach((record) =>
      result.push(
        <TimelineRow
          key={record.id}
          record={record}
          photos={record.photos.appPhotos}
        />,
      ),
    );

    return result;
  }, [records, pendingLength]);

  if (records.length == 0) {
    return null;
  }

  return renderRecords;
}

type PendingTimelineRowProps = {
  localRecord: LocalAlgaeRecordV3;
  algaeRecords: IAlgaeRecords;
};

function PendingTimelineRow({
  localRecord,
  algaeRecords,
}: PendingTimelineRowProps) {
  const [isOpen, setIsOpen] = useState(false);
  const navigation = useNavigation<TimelineScreenNavigationProp>();

  const onPressDelete = () => setIsOpen(true);
  const onConfirmDelete = () => algaeRecords.delete(localRecord.record.id);

  const onEdit = () =>
    navigation.navigate("Record", {
      record: JSON.stringify(localRecord.record),
      requestId: localRecord.requestId,
    });

  // native action sheet (Edit / Delete / Cancel); a Tamagui Menu was planned
  // but is still pre-release, and Alert works the same on iOS and Android
  const onPressMenu = () =>
    Alert.alert(Labels.Modal.PendingRecordActions.title, undefined, [
      {
        text: Labels.Modal.PendingRecordActions.edit,
        onPress: onEdit,
      },
      {
        text: Labels.Modal.PendingRecordActions.delete,
        style: "destructive",
        onPress: onPressDelete,
      },
      { text: Labels.Modal.Cancel, style: "cancel" },
    ]);

  const actionsMenu = (
    <>
      <Modal
        body={Labels.Modal.PendingRecord.body}
        header={Labels.Modal.PendingRecord.header}
        isOpen={isOpen}
        testId={TestIds.Modal.DeletePendingRecord}
        setIsOpen={setIsOpen}
        onConfirm={onConfirmDelete}
      />
      <Pressable
        onPress={onPressMenu}
        testID={TestIds.RecordList.MenuTrigger}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel={Labels.Modal.PendingRecordActions.title}
      >
        <ThreeDotsIcon />
      </Pressable>
    </>
  );

  return (
    <TimelineRow
      record={localRecord.record}
      photos={localRecord.photos}
      actionsMenu={actionsMenu}
    />
  );
}

function usePendingRecordList() {
  const algaeRecords = useAlgaeRecordsContext();
  const pendingRecords = algaeRecords.getPending();

  const renderRecords = useMemo(() => {
    const result: React.JSX.Element[] = [];

    if (pendingRecords.length == 0) {
      return null;
    }

    result.push(
      <Divider
        key={Labels.TimelineScreen.PendingRecords}
        text={Labels.TimelineScreen.PendingRecords}
      />,
    );

    pendingRecords.forEach((record, index) => {
      result.push(
        <PendingTimelineRow
          key={`pending-${index}`}
          localRecord={record}
          algaeRecords={algaeRecords}
        />,
      );
    });

    return result;
  }, [algaeRecords, pendingRecords]);

  return renderRecords;
}

export { ExampleRecordList, useDownloadedRecordList, usePendingRecordList };
