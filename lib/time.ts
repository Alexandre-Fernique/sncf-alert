const TZ = "Europe/Paris";

const ymdFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const hmFmt = new Intl.DateTimeFormat("fr-FR", {
  timeZone: TZ,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const hourFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  hour: "2-digit",
  hourCycle: "h23",
});
const offsetFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  timeZoneName: "longOffset",
});

/** Date Paris (YYYYMMDD) d'un instant. */
export function parisDate(epochS: number): string {
  return ymdFmt.format(new Date(epochS * 1000)).replaceAll("-", "");
}

export function parisHour(epochS: number): number {
  return Number(hourFmt.format(new Date(epochS * 1000)));
}

/** Décalage Paris (secondes) à un instant UTC donné. */
function parisOffsetS(epochMs: number): number {
  const part = offsetFmt
    .formatToParts(new Date(epochMs))
    .find((p) => p.type === "timeZoneName")?.value; // "GMT+01:00"
  const m = part?.match(/GMT([+-])(\d{2}):(\d{2})/);
  if (!m) return 0;
  const s = Number(m[2]) * 3600 + Number(m[3]) * 60;
  return m[1] === "-" ? -s : s;
}

function ymdParts(date: string): [number, number, number] {
  return [Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8))];
}

/** Convertit une heure GTFS (peut dépasser 24:00:00) en epoch secondes. Règle GTFS : midi local − 12 h. */
export function gtfsTimeToEpoch(date: string, hms: string): number {
  const [y, mo, d] = ymdParts(date);
  const noonUtcMs = Date.UTC(y, mo, d, 12);
  const noonLocal = noonUtcMs / 1000 - parisOffsetS(noonUtcMs);
  const [h, mi, s] = hms.split(":").map(Number);
  return noonLocal - 12 * 3600 + h * 3600 + mi * 60 + (s || 0);
}

/** 00:00 Paris du jour de service. */
export function startOfServiceDay(date: string): number {
  const [y, mo, d] = ymdParts(date);
  const approx = Date.UTC(y, mo, d, 0);
  return approx / 1000 - parisOffsetS(approx);
}

export function isoToYmd(iso: string): string {
  return iso.replaceAll("-", "");
}

export function ymdToIso(ymd: string): string {
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
}

/** "12/12" */
export function ymdToShort(ymd: string): string {
  return `${ymd.slice(6, 8)}/${ymd.slice(4, 6)}`;
}

export function formatHm(epochS: number): string {
  return hmFmt.format(new Date(epochS * 1000));
}

export function nowS(): number {
  return Math.floor(Date.now() / 1000);
}
