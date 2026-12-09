import type { DatabaseSync } from "node:sqlite";
import { config as defaultConfig, type Config } from "./config";
import { getDb } from "./db";
import { findTrips, refreshStaticGtfs, staticImportedAt } from "./gtfs-static";
import { computeJourneyState } from "./journey";
import {
  getNotified,
  listJourneys,
  purgeOld,
  saveNotified,
  saveState,
  updateStops,
} from "./journeys-repo";
import { buildPayload, shouldNotify, toNotified } from "./notify-rules";
import { fetchFeed, matchTrip } from "./rt";
import { nowS, parisDate, parisHour, startOfServiceDay } from "./time";
import type { Journey, JourneyState, JourneyView, PlannedStop, RtTrip, WebhookPayload } from "./types";
import { sendWebhook } from "./webhook";

const FAR_INTERVAL_S = 300;
const NEAR_WINDOW_S = 3 * 3600;
const AFTER_ARRIVAL_S = 1800;
const STATIC_RETRY_S = 1800;
const RESCHEDULE_THRESHOLD_S = 300;

type Deps = {
  db: DatabaseSync;
  config: Config;
  fetchFeed: () => Promise<RtTrip[]>;
  sendWebhook: (p: WebhookPayload) => Promise<boolean>;
  refreshStatic: () => Promise<boolean>;
  now: () => number;
};

const depAt = (j: Journey) => j.stops[j.fromIdx].dep ?? j.stops[j.fromIdx].arr ?? 0;
const arrAt = (j: Journey) => j.stops[j.toIdx].arr ?? j.stops[j.toIdx].dep ?? 0;

/** Actif dès 00:00 Paris du jour de service, jusqu'à l'arrivée (retard compris) + 30 min. */
export function isActive(j: Journey, state: JourneyState | null, now: number): boolean {
  if (state?.plannedCancellation) return false; // absent du plan : rien à lire dans le flux
  const end = arrAt(j) + (state?.arrivalDelayMin ?? 0) * 60 + AFTER_ARRIVAL_S;
  return now >= startOfServiceDay(j.date) && now <= end;
}

export function requiredIntervalS(j: Journey, now: number, pollS: number): number {
  return depAt(j) - now > NEAR_WINDOW_S ? FAR_INTERVAL_S : pollS;
}

function scheduledState(now: number): JourneyState {
  return {
    status: "scheduled",
    departureDelayMin: 0,
    arrivalDelayMin: 0,
    delayMin: 0,
    skippedStops: [],
    plannedCancellation: false,
    updatedAt: now,
  };
}

function sameStop(a: PlannedStop, b: PlannedStop): boolean {
  return a.stopId === b.stopId || a.name === b.name;
}

export function createMonitor(deps: Deps) {
  const { db, config } = deps;
  let lastFetch = 0;
  let lastStaticAttempt = 0;
  let ticking = false;
  let rerun = false;
  let refreshing = false;

  async function notifyIfNeeded(j: Journey, state: JourneyState) {
    if (!shouldNotify(getNotified(db, j.id), state, config.delayThresholdMin)) return;
    if (await deps.sendWebhook(buildPayload(j, state))) saveNotified(db, j.id, toNotified(state));
  }

  /** Revérifie les trajets futurs dans le nouveau plan de transport. */
  async function recheckPlans() {
    const today = parisDate(deps.now());
    for (const j of listJourneys(db)) {
      if (j.date <= today) continue; // le jour J, c'est le temps réel qui fait foi
      const from = j.stops[j.fromIdx];
      const to = j.stops[j.toIdx];
      const candidates = findTrips(db, j.trainNumber, j.date);
      let match: { c: (typeof candidates)[number]; fi: number; ti: number } | null = null;
      for (const c of [...candidates].sort((a, b) => Number(b.tripId === j.tripId) - Number(a.tripId === j.tripId))) {
        const fi = c.stops.findIndex((s) => sameStop(s, from));
        const ti = c.stops.findIndex((s) => sameStop(s, to));
        if (fi >= 0 && ti > fi) {
          match = { c, fi, ti };
          break;
        }
      }

      if (!match) {
        const state: JourneyState = {
          status: "cancelled",
          departureDelayMin: 0,
          arrivalDelayMin: 0,
          delayMin: 0,
          skippedStops: [],
          plannedCancellation: true,
          updatedAt: deps.now(),
        };
        saveState(db, j.id, state);
        await notifyIfNeeded(j, state);
        continue;
      }

      const next: Journey = { ...j, tripId: match.c.tripId, stops: match.c.stops, fromIdx: match.fi, toIdx: match.ti };
      const moved =
        Math.abs(depAt(next) - depAt(j)) >= RESCHEDULE_THRESHOLD_S ||
        Math.abs(arrAt(next) - arrAt(j)) >= RESCHEDULE_THRESHOLD_S;
      updateStops(db, j.id, next.tripId, next.stops, next.fromIdx, next.toIdx);

      if (j.state?.plannedCancellation) {
        // Le train est réapparu dans le plan : à annoncer si la suppression l'avait été.
        const wasNotified = getNotified(db, j.id)?.status === "cancelled";
        saveState(db, j.id, {
          ...scheduledState(deps.now()),
          pendingNotice: wasNotified ? "restored" : undefined,
        });
        if (!wasNotified) saveNotified(db, j.id, null);
      } else if (moved) {
        saveState(db, j.id, { ...(j.state ?? scheduledState(deps.now())), pendingNotice: "rescheduled" });
      }
    }
    await sendPlanNotices();
  }

  /**
   * Notifications issues du plan (jours avant le trajet) : retentées à chaque cycle
   * tant que le webhook n'a pas répondu 2xx.
   */
  async function sendPlanNotices() {
    const today = parisDate(deps.now());
    for (const j of listJourneys(db)) {
      if (j.date <= today || !j.state) continue;
      if (j.state.plannedCancellation) {
        await notifyIfNeeded(j, j.state);
      } else if (j.state.pendingNotice) {
        if (await deps.sendWebhook(buildPayload(j, j.state, j.state.pendingNotice))) {
          saveState(db, j.id, { ...j.state, pendingNotice: undefined });
          if (j.state.pendingNotice === "restored") saveNotified(db, j.id, null);
        }
      }
    }
  }

  function maybeRefreshStatic(now: number) {
    if (refreshing || now - lastStaticAttempt < STATIC_RETRY_S) return;
    const at = staticImportedAt(db);
    const stale =
      at === null ||
      now - at > 86400 ||
      // Publication SNCF vers 22 h : un import par soir après 23:00 Paris.
      (parisHour(now) >= 23 && (parisDate(at) !== parisDate(now) || parisHour(at) < 23));
    if (!stale) return;
    lastStaticAttempt = now;
    refreshing = true;
    // En tâche de fond : l'import ne bloque pas le suivi temps réel.
    deps
      .refreshStatic()
      .then((ok) => (ok ? recheckPlans() : undefined))
      .catch((e) => console.error("[monitor] revérification du plan :", e))
      .finally(() => (refreshing = false));
  }

  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const now = deps.now();
      maybeRefreshStatic(now);
      const purged = purgeOld(db, now);
      if (purged) console.log(`[monitor] ${purged} trajet(s) ancien(s) supprimé(s)`);
      if (!refreshing) await sendPlanNotices();

      const active = listJourneys(db).filter((j) => isActive(j, j.state, now));
      if (active.length === 0) return;

      const need = Math.min(...active.map((j) => requiredIntervalS(j, now, config.pollIntervalS)));
      if (now - lastFetch < need - 5) return;

      let feed: RtTrip[];
      try {
        feed = await deps.fetchFeed();
      } catch (e) {
        console.error("[monitor] flux temps réel indisponible :", e);
        return;
      }
      lastFetch = now;

      for (const j of active) {
        const state = computeJourneyState(j, matchTrip(feed, j), now, config.delayThresholdMin);
        saveState(db, j.id, state);
        await notifyIfNeeded(j, state);
      }
    } catch (e) {
      console.error("[monitor] erreur :", e);
    } finally {
      ticking = false;
      if (rerun) {
        rerun = false;
        lastFetch = 0;
        void tick();
      }
    }
  }

  /** Après un ajout : relance un cycle immédiat (ou juste après celui en cours). */
  function kick() {
    if (ticking) {
      rerun = true;
      return;
    }
    lastFetch = 0;
    void tick();
  }

  return { tick, recheckPlans, kick };
}

type Monitor = ReturnType<typeof createMonitor>;
const g = globalThis as unknown as { __sncfMonitor?: Monitor };

export function startMonitor(): Monitor {
  if (g.__sncfMonitor) return g.__sncfMonitor;
  const db = getDb();
  const cfg = defaultConfig;
  const monitor = createMonitor({
    db,
    config: cfg,
    fetchFeed: () => fetchFeed(cfg.rtUrl),
    sendWebhook: (p) => sendWebhook(cfg.haWebhookUrl, p),
    refreshStatic: () => refreshStaticGtfs(db, cfg.staticUrl, cfg.dataDir),
    now: nowS,
  });
  g.__sncfMonitor = monitor;
  setInterval(() => void monitor.tick(), cfg.pollIntervalS * 1000);
  void monitor.tick();
  if (!cfg.haWebhookUrl) console.warn("[monitor] WEBHOOK_URL absente : aucune notification ne sera envoyée");
  console.log(`[monitor] démarré (cycle ${cfg.pollIntervalS} s)`);
  return monitor;
}

export function getMonitor(): Monitor {
  return g.__sncfMonitor ?? startMonitor();
}

export type { JourneyView };
