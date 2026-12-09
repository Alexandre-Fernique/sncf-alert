import path from "node:path";

function num(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export const config = {
  haWebhookUrl: process.env.WEBHOOK_URL || undefined,
  pollIntervalS: num("POLL_INTERVAL_SECONDS", 90),
  delayThresholdMin: num("DELAY_THRESHOLD_MIN", 5),
  dataDir: process.env.DATA_DIR || path.join(process.cwd(), "data"),
  rtUrl: "https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-trip-updates",
  staticUrl:
    "https://eu.ftp.opendatasoft.com/sncf/plandata/Export_OpenData_SNCF_GTFS_NewTripId.zip",
};

export type Config = typeof config;

/** Variation de retard (minutes) qui déclenche une nouvelle notification. */
export const DELTA_MIN = 5;
