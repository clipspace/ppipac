import { describe, expect, it } from "vitest";

import {
  activeSnoozeCount,
  formatDueTime,
  fromDateTimeLocalValue,
  isSnoozed,
  nextMonday,
  nextSaturday,
  relativeDueTime,
  SCHEDULE_PRESETS,
  toDateTimeLocalValue,
  toWireTime,
} from "@/lib/scheduling";

function localDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

describe("scheduling presets", () => {
  it("finds the next Monday and Saturday at 09:00 local time", () => {
    const friday = localDate(2026, 12, 4, 15, 0);
    expect(nextMonday(friday)).toEqual(localDate(2026, 12, 7, 9, 0));
    expect(nextSaturday(friday)).toEqual(localDate(2026, 12, 5, 9, 0));

    const saturdayAfternoon = localDate(2026, 12, 5, 15, 0);
    expect(nextSaturday(saturdayAfternoon)).toEqual(localDate(2026, 12, 12, 9, 0));
    expect(nextMonday(saturdayAfternoon)).toEqual(localDate(2026, 12, 7, 9, 0));
  });

  it("resolves every preset in local wall-clock time", () => {
    const now = localDate(2026, 12, 5, 12, 0);
    const byId = Object.fromEntries(
      SCHEDULE_PRESETS.map((preset) => [preset.id, preset.resolve(now)]),
    );
    expect(byId["later-today"]).toEqual(
      new Date(now.getTime() + 3 * 60 * 60 * 1000),
    );
    expect(byId["tomorrow"]).toEqual(localDate(2026, 12, 6, 9, 0));
    expect(byId["weekend"]).toEqual(localDate(2026, 12, 12, 9, 0));
    expect(byId["next-week"]).toEqual(localDate(2026, 12, 7, 9, 0));
  });

  it("sends RFC 3339 UTC while keeping datetime-local values local", () => {
    const date = localDate(2027, 1, 9, 8, 30);
    expect(toWireTime(date)).toBe(date.toISOString());
    expect(toWireTime(date)).toMatch(/Z$/);
    expect(toDateTimeLocalValue(date)).toBe("2027-01-09T08:30");
  });
});

describe("datetime-local helpers", () => {
  it("round-trips local wall-clock values", () => {
    const date = localDate(2027, 1, 9, 8, 30);
    const value = toDateTimeLocalValue(date);
    expect(value).toBe("2027-01-09T08:30");
    expect(fromDateTimeLocalValue(value)).toEqual(date);
    expect(fromDateTimeLocalValue(`${value}:15`)).toEqual(
      new Date(2027, 0, 9, 8, 30, 15),
    );
    expect(fromDateTimeLocalValue("")).toBeNull();
    expect(fromDateTimeLocalValue("not a date")).toBeNull();
  });

  it("rejects timezone suffixes and rolled-over calendar dates", () => {
    for (const value of [
      "2027-01-09T08:30Z",
      "2027-01-09T08:30+01:00",
      "2027-02-31T08:30",
      "2027-13-01T08:30",
      "2027-01-09T25:00",
    ]) {
      expect(fromDateTimeLocalValue(value), value).toBeNull();
    }
    expect(fromDateTimeLocalValue("2027-01-09T08:30:45")).toEqual(
      new Date(2027, 0, 9, 8, 30, 45),
    );
  });
});

describe("snooze state", () => {
  const now = localDate(2026, 12, 5, 12, 0).getTime();

  it("treats a future snooze as hidden and a past one as returned", () => {
    expect(isSnoozed({ snoozed_until: "2026-12-05T18:00:00.000Z" }, now)).toBe(
      new Date("2026-12-05T18:00:00.000Z").getTime() > now,
    );
    expect(isSnoozed({ snoozed_until: "2020-01-01T00:00:00.000Z" }, now)).toBe(
      false,
    );
    expect(isSnoozed({ snoozed_until: null }, now)).toBe(false);
  });

  it("counts only chats still snoozed", () => {
    expect(
      activeSnoozeCount(
        [
          { snoozed_until: "2027-01-01T00:00:00.000Z" },
          { snoozed_until: "2020-01-01T00:00:00.000Z" },
          { snoozed_until: null },
        ] as never,
        now,
      ),
    ).toBe(1);
  });
});

describe("due labels", () => {
  it("describes same-day, tomorrow, and later times", () => {
    const now = localDate(2026, 12, 5, 12, 0);
    expect(formatDueTime(localDate(2026, 12, 5, 17, 30), now)).toMatch(
      /^Today at/,
    );
    expect(formatDueTime(localDate(2026, 12, 6, 9, 0), now)).toMatch(
      /^Tomorrow at/,
    );
    expect(formatDueTime(localDate(2026, 12, 12, 9, 0), now)).toMatch(
      /at 9:00/,
    );
  });

  it("renders relative minutes, hours, and days", () => {
    const now = localDate(2026, 12, 5, 12, 0);
    expect(relativeDueTime(new Date(now.getTime() - 60_000), now)).toBe("Due now");
    expect(relativeDueTime(new Date(now.getTime() + 20 * 60_000), now)).toBe(
      "In 20 min",
    );
    expect(relativeDueTime(new Date(now.getTime() + 3 * 60 * 60_000), now)).toBe(
      "In 3 hours",
    );
    expect(
      relativeDueTime(new Date(now.getTime() + 2 * 24 * 60 * 60_000), now),
    ).toBe("In 2 days");
  });

  it("returns an empty label for invalid timestamps and avoids odd plurals", () => {
    const now = localDate(2026, 12, 5, 12, 0);
    expect(formatDueTime("not a date", now)).toBe("");
    expect(relativeDueTime("not a date", now)).toBe("");
    expect(relativeDueTime(new Date(now.getTime() + 60 * 60_000), now)).toBe(
      "In 1 hour",
    );
    expect(
      relativeDueTime(new Date(now.getTime() + 24 * 60 * 60_000), now),
    ).toBe("In 1 day");
    expect(isSnoozed({ snoozed_until: "not a date" }, now.getTime())).toBe(false);
  });
});
