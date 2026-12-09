"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { JourneyState, JourneyView, PlannedStop, TripCandidate } from "@/lib/types";

const hm = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const fmt = (s: number | null) => (s ? hm.format(new Date(s * 1000)) : "--:--");
const depOf = (s: PlannedStop) => s.dep ?? s.arr;
const arrOf = (s: PlannedStop) => s.arr ?? s.dep;
const shortDate = (ymd: string) => `${ymd.slice(6, 8)}/${ymd.slice(4, 6)}`;

function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
}

function badge(s: JourneyState | null): { label: string; cls: string } {
  if (!s) return { label: "Prévu", cls: "muted" };
  switch (s.status) {
    case "cancelled":
      return { label: s.plannedCancellation ? "SUPPRIMÉ (prévu)" : "SUPPRIMÉ", cls: "bad" };
    case "partially_cancelled":
      return { label: `Arrêts supprimés : ${s.skippedStops.join(", ")}`, cls: "bad" };
    case "delayed":
      return { label: `Retard +${s.departureDelayMin} / +${s.arrivalDelayMin} min`, cls: "warn" };
    case "on_time":
      return {
        label: s.delayMin > 0 ? `À l'heure (+${s.delayMin} min)` : "À l'heure",
        cls: "ok",
      };
    case "no_data":
      return { label: "Pas de données temps réel", cls: "muted" };
    default:
      return { label: "Prévu", cls: "muted" };
  }
}

export default function Page() {
  const [journeys, setJourneys] = useState<JourneyView[]>([]);
  const [webhookConfigured, setWebhookConfigured] = useState(true);
  const [number, setNumber] = useState("");
  const [date, setDate] = useState(todayIso());
  const [candidates, setCandidates] = useState<TripCandidate[]>([]);
  const [tripIdx, setTripIdx] = useState(0);
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/journeys", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    setJourneys(data.journeys);
    setWebhookConfigured(data.webhookConfigured);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  const trip = candidates[tripIdx];
  const fromIdx = trip ? trip.stops.findIndex((s) => s.stopId === fromId) : -1;
  const toOptions = useMemo(() => (trip ? trip.stops.slice(fromIdx + 1) : []), [trip, fromIdx]);

  function selectTrip(c: TripCandidate | undefined) {
    if (!c) return;
    setFromId(c.stops[0].stopId);
    setToId(c.stops[c.stops.length - 1].stopId);
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setCandidates([]);
    setBusy(true);
    try {
      const res = await fetch(`/api/search?number=${encodeURIComponent(number)}&date=${date}`);
      const data = await res.json();
      if (!res.ok) return setError(data.error ?? "Erreur");
      setCandidates(data.candidates);
      setTripIdx(0);
      selectTrip(data.candidates[0]);
    } finally {
      setBusy(false);
    }
  }

  async function track() {
    if (!trip) return;
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/journeys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tripId: trip.tripId,
          trainNumber: trip.trainNumber,
          date,
          fromStopId: fromId,
          toStopId: toId,
        }),
      });
      const data = await res.json();
      if (!res.ok) return setError(data.error ?? "Erreur");
      setCandidates([]);
      setNumber("");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number) {
    await fetch(`/api/journeys/${id}`, { method: "DELETE" });
    await load();
  }

  async function testWebhook() {
    setTestResult("…");
    const res = await fetch("/api/webhook-test", { method: "POST" });
    const data = await res.json().catch(() => ({ ok: false }));
    setTestResult(data.ok ? "Webhook OK" : "Échec du webhook (voir les logs)");
  }

  return (
    <main>
      <h1>Suivi trains SNCF</h1>

      {!webhookConfigured && (
        <p className="banner">WEBHOOK_URL n&apos;est pas configurée : aucune notification ne sera envoyée.</p>
      )}

      <section className="card">
        <form onSubmit={search} className="row">
          <label>
            N° de train
            <input
              value={number}
              onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))}
              inputMode="numeric"
              placeholder="6123"
              required
            />
          </label>
          <label>
            Date
            <input type="date" value={date} min={todayIso()} onChange={(e) => setDate(e.target.value)} required />
          </label>
          <button disabled={busy || !number}>Chercher</button>
        </form>

        {candidates.length > 1 && (
          <label>
            Circulation
            <select
              value={tripIdx}
              onChange={(e) => {
                const i = Number(e.target.value);
                setTripIdx(i);
                selectTrip(candidates[i]);
              }}
            >
              {candidates.map((c, i) => (
                <option key={c.tripId} value={i}>
                  {c.stops[0].name} {fmt(depOf(c.stops[0]))} → {c.stops[c.stops.length - 1].name}
                </option>
              ))}
            </select>
          </label>
        )}

        {trip && (
          <div className="row">
            <label>
              Montée
              <select
                value={fromId}
                onChange={(e) => {
                  setFromId(e.target.value);
                  const fi = trip.stops.findIndex((s) => s.stopId === e.target.value);
                  const ti = trip.stops.findIndex((s) => s.stopId === toId);
                  if (ti <= fi) setToId(trip.stops[trip.stops.length - 1].stopId);
                }}
              >
                {trip.stops.slice(0, -1).map((s) => (
                  <option key={s.stopId} value={s.stopId}>
                    {s.name} — {fmt(depOf(s))}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Descente
              <select value={toId} onChange={(e) => setToId(e.target.value)}>
                {toOptions.map((s) => (
                  <option key={s.stopId} value={s.stopId}>
                    {s.name} — {fmt(arrOf(s))}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={track} disabled={busy}>
              Suivre
            </button>
          </div>
        )}

        {error && <p className="error">{error}</p>}
      </section>

      <section>
        {journeys.length === 0 && <p className="muted">Aucun trajet suivi.</p>}
        <ul className="list">
          {journeys.map((j) => {
            const from = j.stops[j.fromIdx];
            const to = j.stops[j.toIdx];
            const b = badge(j.state);
            return (
              <li key={j.id} className="card">
                <div className="title">
                  <strong>{j.trainNumber}</strong> · {shortDate(j.date)} &nbsp; {from.name} {fmt(depOf(from))} →{" "}
                  {to.name} {fmt(arrOf(to))}
                </div>
                <div className="row between">
                  <span className={`badge ${b.cls}`}>{b.label}</span>
                  <span className="muted small">
                    {j.state ? `maj ${fmt(j.state.updatedAt)}` : "surveillance du plan"}
                  </span>
                  <button className="ghost" onClick={() => remove(j.id)}>
                    Retirer
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <footer className="row">
        <button className="ghost" onClick={testWebhook}>
          Tester le webhook
        </button>
        <span className="muted small">{testResult}</span>
      </footer>
    </main>
  );
}
