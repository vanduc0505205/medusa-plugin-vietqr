/**
 * Medusa UI `<Table.Cell>` defaults to `py-0`. Apply comfortable vertical
 * padding across all non-colspan data cells so multi-line Admin table rows
 * do not touch horizontal row borders.
 */
export const ADMIN_TABLE_CLASS = "[&_tbody_td:not([colspan])]:py-3"
