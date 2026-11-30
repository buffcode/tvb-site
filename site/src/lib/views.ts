export function active<T extends { archived: boolean }>(items: readonly T[]): T[] {
  return items.filter((item) => !item.archived);
}
