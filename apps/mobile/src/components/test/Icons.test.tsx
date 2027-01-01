import React from "react";
import { Platform } from "react-native";
import { render } from "@testing-library/react-native";
import { ProvidersForTesting } from "../../mocks/ProvidersForTesting";
import { PictureIcon, SnowIcon } from "../media";

describe("Icons test suite", () => {
  describe("android", () => {
    beforeEach(() => {
      Platform.OS = "android";
    });

    afterEach(() => {
      Platform.OS = "ios";
    });

    test("picture icon", () => {
      const { toJSON } = render(
        <ProvidersForTesting>
          <PictureIcon />
        </ProvidersForTesting>,
      );
      expect(toJSON()).toMatchSnapshot();
    });

    test("snow icon", () => {
      const { toJSON } = render(
        <ProvidersForTesting>
          <SnowIcon />
        </ProvidersForTesting>,
      );
      expect(toJSON()).toMatchSnapshot();
    });
  });

  describe("ios", () => {
    test("picture icon", () => {
      const { toJSON } = render(
        <ProvidersForTesting>
          <PictureIcon />
        </ProvidersForTesting>,
      );
      expect(toJSON()).toMatchSnapshot();
    });

    test("snow icon", () => {
      const { toJSON } = render(
        <ProvidersForTesting>
          <SnowIcon />
        </ProvidersForTesting>,
      );
      expect(toJSON()).toMatchSnapshot();
    });
  });
});
