const dateInSeoul = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });

export function seoulCalendarDay(date = new Date()) {
  return dateInSeoul.format(date);
}
