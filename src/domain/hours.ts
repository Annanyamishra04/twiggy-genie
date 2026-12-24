/**
 * Opening hours. Assumptions: all six dataset cities use India Standard Time (UTC+05:30, no daylight
 * saving); the opening minute is inclusive and the closing minute exclusive; a closing time earlier
 * than the opening time means the window crosses midnight ("18:00-02:00").
 */
const IST_OFFSET_MINUTES = 330;

export function istMinutesOfDay(now: Date): number {
  return (now.getUTCHours() * 60 + now.getUTCMinutes() + IST_OFFSET_MINUTES) % 1440;
}

export function isWithinHours(openHours: string, now: Date): boolean {
  const m = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(openHours);
  if (!m) return false; // unreadable hours: fail closed
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = Number(m[3]) * 60 + Number(m[4]);
  const t = istMinutesOfDay(now);
  return start <= end ? t >= start && t < end : t >= start || t < end;
}

/** is_open=false overrides the timetable. */
export function isOpenNow(r: { is_open: boolean; open_hours: string }, now: Date): boolean {
  return r.is_open && isWithinHours(r.open_hours, now);
}
