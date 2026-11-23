import React, { useState } from "react";
import { Appearance } from "react-native";
import {
  Box,
  Heading,
  HStack,
  Switch,
  Text,
  VStack,
  useColorMode,
} from "native-base";
import {
  Divider,
  DiskUsage,
  ThemedBox,
  UserIdentityInput,
} from "../components";
import { getAppSettings, setAppSettings } from "../../AppSettings";
import { colorModeManager } from "../providers";
import { Headers, Labels, TestIds } from "../constants";

type SettingsGroupProps = {
  label: string;
  children: React.JSX.Element;
};

function SettingsGroup({ label, children }: SettingsGroupProps) {
  return (
    <Box px="2">
      <Heading my={1} size="sm">
        {label}
      </Heading>
      {children}
    </Box>
  );
}

type SettingsGroupItemProps = {
  label: string;
  right:
    | React.JSX.Element
    | ((props: { setLabel: (value: string) => void }) => React.JSX.Element);
};

function SettingsGroupItem({ label, right }: SettingsGroupItemProps) {
  const [labelValue, setLabel] = useState(label);

  return (
    <HStack height="10" justifyContent="space-between">
      <Text mt="3" fontSize="md">
        {labelValue}
      </Text>
      {typeof right == "function" ? right({ setLabel }) : right}
    </HStack>
  );
}

export function SettingsScreen() {
  const [{ showGpsWarning }, setSettings] = useState(getAppSettings());
  const { colorMode, toggleColorMode } = useColorMode();

  const toggleColorModeAndPersist = () => {
    colorModeManager.set(colorMode == "light" ? "dark" : "light");
    Appearance.setColorScheme(colorMode == "light" ? "dark" : "light");
    toggleColorMode();
  };

  return (
    <ThemedBox>
      <VStack>
        <Box mb="1">
          <SettingsGroup label={Headers.Profile}>
            <UserIdentityInput />
          </SettingsGroup>
        </Box>
        <Divider />

        <SettingsGroup label={Headers.Prompts}>
          <SettingsGroupItem
            label={Labels.SettingsScreen.ManualCoordinates}
            right={
              <Switch
                testID={TestIds.SettingsScreen.ShowGpsWarning}
                onToggle={() => {
                  setSettings((prev) => ({
                    ...setAppSettings({
                      ...prev,
                      showGpsWarning: !prev.showGpsWarning,
                    }),
                  }));
                }}
                isChecked={showGpsWarning}
              />
            }
          />
        </SettingsGroup>
        <Divider />

        <SettingsGroup label={Headers.Theme}>
          <SettingsGroupItem
            label={Labels.SettingsScreen.DarkMode}
            right={
              <Switch
                testID="Dark Mode"
                onToggle={toggleColorModeAndPersist}
                isChecked={colorMode == "dark"}
              />
            }
          />
        </SettingsGroup>
        <Divider />

        <SettingsGroup label={Headers.DiskUsage}>
          <SettingsGroupItem label="Calculating" right={DiskUsage} />
        </SettingsGroup>
      </VStack>
    </ThemedBox>
  );
}
