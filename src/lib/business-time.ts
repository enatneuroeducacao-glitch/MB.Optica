const parts = (date: Date) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).formatToParts(date);

const value = (date: Date, type: string) => Number(parts(date).find((part) => part.type === type)?.value || 0);

export function startOfBusinessDay(date: Date = new Date()): Date {
  return new Date(Date.UTC(value(date, "year"), value(date, "month") - 1, value(date, "day"), 3));
}

export function businessMonthKey(date: Date): string {
  return String(value(date, "year")) + "-" + String(value(date, "month")).padStart(2, "0");
}

export function startOfBusinessMonth(date: Date = new Date()): Date {
  return new Date(Date.UTC(value(date, "year"), value(date, "month") - 1, 1, 3));
}

export function startOfPreviousBusinessMonth(date: Date = new Date()): Date {
  const current = startOfBusinessMonth(date);
  return new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - 1, 1, 3));
}
