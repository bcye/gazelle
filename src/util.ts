export function withoutUndefined<T>(
  obj: Record<string, T | undefined>
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([_, value]) => value !== undefined)
  ) as Record<string, T>
}
