import { formatDistanceToNowStrict } from "date-fns";
import { GST_LABELS, type GstStatus } from "@/types";
import { IST_TIME_ZONE } from "@/lib/ist-date";

export function formatInr(value: number) {
  return `₹${Number(value || 0).toLocaleString("en-IN")}`;
}

export function formatRelative(iso: string | Date | null | undefined) {
  if (!iso) return "";
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return formatDistanceToNowStrict(date, { addSuffix: true });
}

export function gstLabel(status: string) {
  return GST_LABELS[status as GstStatus] ?? status;
}

const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: IST_TIME_ZONE,
});

/** Date as shown to users: always IST, independent of server or browser timezone. */
export function formatDate(iso: string | Date | null | undefined) {
  if (!iso) return "—";
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return dateFormatter.format(date);
}
