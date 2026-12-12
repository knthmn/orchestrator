import { useLingui } from "@lingui/react/macro";
import { useState } from "react";

import {
  SearchableSelect,
  type SelectOption,
} from "@/components/ui/searchable-select";
import { browserTimeZone } from "@/lib/triggerSchedule";

export function timeZoneOffset(timeZone: string, at: Date): string {
  const part = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  })
    .formatToParts(at)
    .find((item) => item.type === "timeZoneName")?.value;
  if (part === undefined || part === "GMT") return "UTC+00:00";
  return part.replace("GMT", "UTC");
}

export function timeZoneOptions(
  browserZone: string,
  at: Date,
  browserLabel: string,
): SelectOption[] {
  const zones = new Set(Intl.supportedValuesOf("timeZone"));
  zones.add("UTC");
  zones.delete(browserZone);
  return [browserZone, ...[...zones].toSorted()].map((zone) => ({
    value: zone,
    label: zone.replaceAll("_", " "),
    description:
      zone === browserZone
        ? `${timeZoneOffset(zone, at)} · ${browserLabel}`
        : timeZoneOffset(zone, at),
    keywords: zone.split("/").join(" "),
  }));
}

export function TimeZonePicker({
  value,
  onValueChange,
  id,
  disabled,
  className,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: {
  value: string;
  onValueChange: (value: string) => void;
  id?: string | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  "aria-invalid"?: boolean | undefined;
  "aria-describedby"?: string | undefined;
}) {
  const { t } = useLingui();
  const [options] = useState(() =>
    timeZoneOptions(browserTimeZone(), new Date(), t`Browser`),
  );
  const known = options.some((option) => option.value === value);
  const withValue = known ? options : [{ value, label: value }, ...options];
  return (
    <SearchableSelect
      label={t`Time zone`}
      options={withValue}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
      searchPlaceholder={t`Search city or region`}
      id={id}
      disabled={disabled}
      className={className}
      aria-invalid={ariaInvalid}
      aria-describedby={ariaDescribedBy}
    />
  );
}
