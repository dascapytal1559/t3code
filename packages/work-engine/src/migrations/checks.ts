/** A closed list written into a CHECK. A list that grows needs a migration. */
export const list = (values: ReadonlyArray<string>) =>
  values.map((value) => `'${value}'`).join(", ");

export const DATE = "GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'";
