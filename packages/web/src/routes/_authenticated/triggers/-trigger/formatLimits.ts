const KILOBYTE = 1024;

export function formatBytes(locale: string, bytes: number): string {
  const kilobytes = bytes / KILOBYTE;
  const isMegabytes = kilobytes >= KILOBYTE;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: isMegabytes ? "megabyte" : "kilobyte",
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(isMegabytes ? kilobytes / KILOBYTE : kilobytes);
}
