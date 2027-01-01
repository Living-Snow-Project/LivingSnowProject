/* global module */
// Jest 29 does not recognize React 19 elements passed as props (such as a list's refreshControl) and
// prints everything they refer to, which never fits in a string. Print only the element's name.
const reactElement = Symbol.for("react.transitional.element");

const nameOf = (type) =>
  typeof type === "string"
    ? type
    : type?.displayName || type?.name || "Component";

module.exports = {
  test: (value) => value?.$$typeof === reactElement,
  serialize: (value) => `<${nameOf(value.type)} />`,
};
