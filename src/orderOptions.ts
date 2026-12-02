export function isOrderOptionSelected(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === "yes";
}
