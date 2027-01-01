import React, { useState } from "react";
import { Pressable } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Sheet, Text, XStack, useTheme } from "tamagui";

type Action = {
  label: string;
  iconName: React.ComponentProps<typeof Ionicons>["name"];
  testId: string;
  onPress: () => void;
};

type ActionsMenuProps = {
  label: string;
  testId: string;
  actions: Action[];
};

// A Sheet, because Tamagui's Menu renders nothing on native without zeego and its native modules.
export function ActionsMenu({ label, testId, actions }: ActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const theme = useTheme();

  return (
    <>
      <Pressable
        testID={testId}
        accessibilityRole="button"
        accessibilityLabel={label}
        hitSlop={12}
        onPress={() => setOpen(true)}
      >
        <Ionicons
          name="ellipsis-horizontal-outline"
          size={22}
          color={theme.color.val}
        />
      </Pressable>

      <Sheet
        modal
        open={open}
        onOpenChange={setOpen}
        snapPointsMode="fit"
        dismissOnSnapToBottom
        unmountChildrenWhenHidden
      >
        <Sheet.Overlay />
        <Sheet.Frame paddingTop="$2" paddingBottom="$8">
          {actions.map((action) => (
            <Pressable
              key={action.testId}
              testID={action.testId}
              accessibilityRole="button"
              onPress={() => {
                setOpen(false);
                action.onPress();
              }}
            >
              <XStack
                paddingHorizontal="$4"
                paddingVertical="$3"
                alignItems="center"
                gap="$3"
              >
                <Ionicons
                  name={action.iconName}
                  size={20}
                  color={theme.color.val}
                />
                <Text>{action.label}</Text>
              </XStack>
            </Pressable>
          ))}
        </Sheet.Frame>
      </Sheet>
    </>
  );
}
