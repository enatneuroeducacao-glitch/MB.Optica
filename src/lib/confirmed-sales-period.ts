import { businessMonthKey, startOfBusinessDay } from "@/lib/business-time";

// The operational sales integration was confirmed from 17/10/2026 onward.
// Older records remain available as BeepStart history and must not be counted twice.
export const CONFIRMED_SALES_START = new Date(Date.UTC(2026, 9, 17, 3));

export function isInConfirmedSalesPeriod(value: Date | string | number): boolean {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  // The cutover applies only to October 2026. Earlier months remain valid
  // historical sales and must continue contributing to year-over-year reports.
  if (businessMonthKey(date) !== "2026-10") return true;
  return startOfBusinessDay(date).getTime() >= CONFIRMED_SALES_START.getTime();
}
