// Shared by bid scheduling and the daily outreach volume check. Dates are local calendar days.
export const addDays = (day, n) => { const t = new Date(`${day}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

// n-th (or last, n=-1) weekday of a month; weekday 0=Sunday.
function nthWeekday(year, month, weekday, n) {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1));
    return new Date(Date.UTC(year, month - 1, 1 + ((weekday - first.getUTCDay() + 7) % 7) + (n - 1) * 7)).toISOString().slice(0, 10);
  }
  const last = new Date(Date.UTC(year, month, 0));
  return new Date(Date.UTC(year, month - 1, last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7))).toISOString().slice(0, 10);
}
const observedDay = day => { const w = new Date(`${day}T12:00:00Z`).getUTCDay(); return w === 6 ? addDays(day, -1) : w === 0 ? addDays(day, 1) : day; };

// Days US construction offices usually do not work.
export function usHolidays(year) {
  const thanksgiving = nthWeekday(year, 11, 4, 4);
  return [observedDay(`${year}-01-01`), nthWeekday(year, 5, 1, -1), observedDay(`${year}-07-04`), nthWeekday(year, 9, 1, 1),
    thanksgiving, addDays(thanksgiving, 1), `${year}-12-24`, observedDay(`${year}-12-25`), `${year}-12-31`];
}

const closures = new Map();
export function isOfficeHoliday(day) {
  const year = Number(day.slice(0, 4));
  // A Saturday New Year's Day is observed in the preceding year.
  if (!closures.has(year)) closures.set(year, new Set([...usHolidays(year), ...usHolidays(year + 1)]));
  return closures.get(year).has(day);
}
