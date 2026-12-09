# Suivi trains SNCF → Webhook

Suit des trajets SNCF précis (n° de train + date + gare de montée + gare de descente) et
appelle un webhook en cas de retard ou de suppression.

- **Données temps réel** : flux GTFS-RT SNCF (un seul appel couvre tout le réseau, ~200 Ko gzip).
  Interrogé seulement le jour d'un trajet suivi : toutes les 5 min, puis toutes les 90 s dans
  les 3 h qui précèdent le départ. Aucun appel les autres jours.
- **Plan de transport** : GTFS statique SNCF, rechargé chaque soir après 23 h. Les trajets
  futurs y sont revérifiés (suppression prévue, horaires modifiés).

## Lancer

```bash
cp .env.example .env   # puis renseigner WEBHOOK_URL
docker compose up -d --build
```

Interface : http://localhost:3000. Au premier démarrage, l'import du plan de transport
prend environ une minute.

| Variable | Défaut | Rôle |
|---|---|---|
| `WEBHOOK_URL` | — | URL du webhook (obligatoire pour notifier) |
| `POLL_INTERVAL_SECONDS` | `90` | cadence près du départ |
| `DELAY_THRESHOLD_MIN` | `5` | retard minimum notifié |

Les données (SQLite + plan de transport) sont dans le volume Docker `sncf-data`.

## Notifications envoyées

- train supprimé (en temps réel ou déjà prévu dans le plan), ou gare de montée/descente supprimée ;
- arrêts supprimés sur le trajet ;
- premier retard ≥ 5 min, puis chaque variation ≥ 5 min (retour à l'heure compris) ;
- horaires modifiés dans le plan.

Le retard pris en compte est le plus grand entre le départ de la gare de montée et l'arrivée
à la gare de descente. Si l'appel au webhook échoue, il est retenté au cycle suivant.

## Webhook

Payload JSON reçu :

```json
{
  "title": "Train 5516 — retard 35 min",
  "message": "Lyon Part Dieu 11:38 (+20) → Nancy 17:02 (+35)",
  "train_number": "5516", "date": "2026-12-08", "status": "delayed",
  "delay_minutes": 35, "departure_delay_minutes": 20, "arrival_delay_minutes": 35,
  "skipped_stops": [], "from": "Lyon Part Dieu", "to": "Nancy"
}
```

`status` : `delayed`, `on_time`, `partially_cancelled`, `cancelled`, `rescheduled`, `test`.


```yaml
automation:
  - alias: Alerte train SNCF
    trigger:
      - platform: webhook
        webhook_id: sncf-train
        allowed_methods: [POST]
        local_only: true
    action:
      - service: notify.mobile_app_mon_telephone
        data:
          title: "{{ trigger.json.title }}"
          message: "{{ trigger.json.message }}"
```

Le bouton « Tester le webhook » de l'interface envoie un message de test.

## Développement

```bash
pnpm install
WEBHOOK_URL=… pnpm dev
```
