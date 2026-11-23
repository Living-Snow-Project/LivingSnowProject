import type React from "react";
import { useToast } from "native-base";

function useAlgaeToast() {
  const toast = useToast();

  return {
    show: (component: React.JSX.Element) => {
      toast.show({
        placement: "top",
        duration: 2000,
        render: () => component,
      });
    },
  };
}

export { useAlgaeToast as useToast };
