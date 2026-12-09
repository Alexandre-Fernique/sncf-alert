/** Horaires en epoch secondes, dates de service au format YYYYMMDD. */
export type PlannedStop = {
  stopId: string;
  name: string;
  seq: number;
  arr: number | null;
  dep: number | null;
};

export type TripCandidate = {
  tripId: string;
  trainNumber: string;
  date: string;
  stops: PlannedStop[];
};

export type Journey = {
  id: number;
  trainNumber: string;
  date: string;
  tripId: string;
  fromIdx: number;
  toIdx: number;
  stops: PlannedStop[];
  createdAt: number;
};

export type Status =
  | "scheduled"
  | "on_time"
  | "delayed"
  | "partially_cancelled"
  | "cancelled"
  | "no_data";

export type JourneyState = {
  status: Status;
  departureDelayMin: number;
  arrivalDelayMin: number;
  delayMin: number;
  skippedStops: string[];
  plannedCancellation: boolean;
  /** Notification « plan » à (re)tenter : horaires modifiés ou train rétabli. */
  pendingNotice?: "rescheduled" | "restored";
  updatedAt: number;
};

export type NotifiedState = {
  status: Status;
  delayMin: number;
  skippedStops: string[];
};

/** Retards en secondes. */
export type RtStop = {
  stopId: string;
  arrDelay: number | null;
  depDelay: number | null;
  skipped: boolean;
};

export type RtTrip = {
  tripId: string;
  startDate: string;
  canceled: boolean;
  stops: RtStop[];
};

export type WebhookPayload = {
  title: string;
  message: string;
  train_number: string;
  date: string;
  status: Status | "rescheduled" | "restored" | "test";
  delay_minutes: number;
  departure_delay_minutes: number;
  arrival_delay_minutes: number;
  skipped_stops: string[];
  from: string;
  to: string;
};

export type JourneyView = Journey & { state: JourneyState | null };
