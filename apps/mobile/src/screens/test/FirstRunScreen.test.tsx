import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import { ProvidersForTesting } from "../../mocks/ProvidersForTesting";
import { FirstRunScreenNavigationProp } from "../../navigation/Routes";
import { FirstRunScreen } from "../FirstRunScreen";
import { Labels } from "../../constants";

test("validates Welcome Screen navigation", () => {
  const navigation: FirstRunScreenNavigationProp =
    {} as FirstRunScreenNavigationProp;
  navigation.navigate = jest.fn();

  const { getByText, toJSON } = render(
    <ProvidersForTesting>
      <FirstRunScreen navigation={navigation} />
    </ProvidersForTesting>,
  );

  fireEvent.press(getByText(Labels.FirstRunScreen.StartReporting));

  expect(navigation.navigate).toBeCalledWith("Timeline");
  expect(toJSON()).toMatchSnapshot();
});
