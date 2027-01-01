import React from "react";
import { TamaguiProvider } from "tamagui";
import tamaguiConfig from "../../tamagui.config";
import { ToastProvider } from "../components/feedback";

type ProvidersForTestingProps = {
  children: React.ReactNode;
};

// the UI providers App.tsx wraps every screen in
export function ProvidersForTesting({ children }: ProvidersForTestingProps) {
  return (
    <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
      <ToastProvider>{children}</ToastProvider>
    </TamaguiProvider>
  );
}
