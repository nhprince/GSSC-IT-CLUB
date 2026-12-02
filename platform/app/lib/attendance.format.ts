/** Club operations run on Bangladesh Standard Time (UTC+6, no daylight saving). */
const CLUB_TIME_ZONE = "Asia/Dhaka";

export function formatClubDateTime(iso: string) {
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: CLUB_TIME_ZONE,
  });
}

/** A `datetime-local` value has no offset; interpret it as Bangladesh time. */
export function clubLocalToIso(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return "";
  return `${value}${value.length === 16 ? ":00" : ""}+06:00`;
}

/** Default value for a `datetime-local` input: "now" in Bangladesh time. */
export function clubNowForInput(now = new Date()) {
  const shifted = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 16);
}
