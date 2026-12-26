import { useLingui } from "@lingui/react/macro";

import type { TriggerSchedule } from "@/definitions/trigger.defn";
import { browserTimeZone, describeSchedule } from "@/lib/triggerSchedule";

const DAILY = /^At (\d\d:\d\d) \((.+)\)$/;

export function useRecurrenceLabel() {
  const { t, i18n } = useLingui();
  return (schedule: TriggerSchedule): string => {
    if (schedule.type === "once") {
      const timeZone = schedule.timeZone ?? browserTimeZone();
      const time = new Intl.DateTimeFormat(i18n.locale, {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        timeZone,
      }).format(new Date(schedule.runAt));
      return t`Once, ${time} (${timeZone})`;
    }
    const text = describeSchedule(schedule, { locale: i18n.locale });
    const daily = DAILY.exec(text);
    if (daily === null) return text.replace(", only on ", ", every ");
    const [, time, timeZone] = daily;
    return t`Every day at ${time} (${timeZone})`;
  };
}
