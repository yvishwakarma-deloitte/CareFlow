# SteadyPulse — Resilient Referral Orchestration Platform

A hackathon-grade reference implementation that hardens Humana's referral /
prior-authorization flow across **Athena, Availity, PCOIL, MuleSoft and
Salesforce**. SteadyPulse is a BFF/orchestrator that sits between the front-end
and the fragile downstream mesh and adds three capabilities that directly attack
the stated pain points. The UI is organised into **three tabs, one per problem**:

| Tab | Pain point | SteadyPulse capability |
|---|---|---|
| **1 · System Status & Alerting** | Silent downstream failures discovered hours later | Live health probes, circuit breakers, proactive alerts, an auth-chain diagram, and per-operation pre-flight readiness before staff start work. |
| **2 · Persistent Records** | Destructive data wipes force manual re-creation of linked records | The **SteadyPulse Ledger** — one persistent, versioned, audit-trailed store that mirrors & links records from every system and survives downstream wipes (with live wipe/restore demo). |
| **3 · AI Referral Automation** | Manual referral coordination is a throughput ceiling | Draft a referral with the AI agent **or by hand**, review & edit, approve, then submit through a resilient saga + durable outbox. |

AI suggestions use **Google Gemini** when `GEMINI_API_KEY` is set (OpenAI as a
fallback), otherwise a built-in deterministic clinical rule-engine so the demo
runs fully offline.

---

## Architecture

```
                ┌──────────────────────────────────────────────┐
   React  ────► │           SteadyPulse Orchestrator (BFF)        │
  dashboard     │                                                │
   (SSE)        │  Health Monitor ─ Circuit Breakers ─ Alerting  │
                │  AI Referral Assistant (LLM / rule-engine)     │
                │  Referral Saga ─ Transactional Outbox          │
                │ SteadyPulse Ledger (SQLite: versions/audit/link)│
                └───────┬───────────┬───────────┬───────────────┘
                        │           │           │
             ┌──────────▼──┐  ┌─────▼─────┐  ┌──▼────────┐
             │   MuleSoft  │  │   PCOIL   │  │  (probes) │
             └───┬─────┬───┘  └─────┬─────┘  └───────────┘
                 │     │            │
          ┌──────▼─┐ ┌─▼────────┐ ┌─▼──────┐
          │Availity│ │Salesforce│ │ Athena │
          └────────┘ └──────────┘ └────────┘
```

The downstream systems are **simulated in-process** so you can toggle any of
them up / degraded / down (or wipe their DB) live from the dashboard and watch
SteadyPulse react.

### The referral saga (the money path)

`FE → MuleSoft → Availity (eligibility + prior-auth) → Athena (write-back) → FE`

Every step is recorded in `saga_steps` and the audit log with a correlation id.
If any system is unavailable mid-flight the work is **durably queued in the
outbox**, an alert fires, and it **auto-completes the moment the system
recovers** — even across a full backend restart. Nothing is lost; no manual
re-entry.

---

## Quick start

Two terminals (Node 22+ required; tested on Node 26):

```bash
# Terminal 1 — backend (http://localhost:4000)
cd backend
npm install
npm run dev

# Terminal 2 — frontend (http://localhost:5173)
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**.

> **AI mode:** with no config the AI uses a built-in deterministic clinical
> rule-engine (fully offline). To use a real LLM, copy `backend/.env.example`
> to `backend/.env` and set `GEMINI_API_KEY` (preferred) or `OPENAI_API_KEY`.

> **Reset state:** delete `backend/steadypulse.db` and restart the backend for a
> pristine demo (or POST `/api/admin/reseed`).

---

## 4-minute demo script

1. **Healthy baseline (Tab 1).** All five systems green, live latency sparklines,
   circuit = closed, auth-chain healthy, all operations "Ready".
2. **AI drafts a referral (Tab 3).** Choose **AI-assisted**, pick a patient
   (e.g. *James Whitfield*, coronary disease). Click **AI Draft**. The agent
   proposes specialty, ICD-10 + CPT codes, provider, facility, urgency and
   notes with a confidence score.
3. **Or do it by hand.** Switch to **Manual**, pick a patient, enter codes and
   pick a provider/facility yourself — same review & approve path.
4. **Human-in-the-loop.** Edit the provider / notes, then **Approve & Submit**.
   Watch the saga steps turn green and the auth write back to Athena.
5. **Cause an outage (Tab 1).** Click **Down** on *Availity*. A critical alert
   fires instantly; readiness flips to "Blocked" and the pre-flight banner warns.
6. **Resilience.** Approve another referral. It goes **queued** (not failed) and
   lands in the durable outbox (Tab 2). Click **Up** on Availity — the queued
   referral **auto-completes** within seconds.
7. **Survive a wipe (Tab 2).** Click **Wipe Athena DB**. The Ledger still shows
   all patients (open one — "unavailable in Athena, Ledger copy intact"). Click
   **Restore Athena from Ledger** to rehydrate.
8. **Survive a restart.** Queue a referral with a system down, restart the
   backend — on boot the outbox drains and the referral completes.

---

## Key API endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Per-system health + history |
| GET | `/api/summary` | Dashboard counters |
| GET | `/api/preflight` / `/api/preflight/:action` | Per-operation readiness checks |
| GET | `/api/stream` | SSE: health, alerts, audit, referral, outbox |
| POST | `/api/ai/draft` | AI-draft a referral from a patient profile |
| POST | `/api/referrals` | Create a referral manually (no AI) |
| GET/PATCH | `/api/referrals[/:id]` | List / inspect / edit referrals |
| POST | `/api/referrals/:id/approve` | Human approval → resilient submit |
| GET | `/api/outbox` | Write-behind queue + stats |
| GET | `/api/audit` | Full audit trail (filter by `correlationId`) |
| POST | `/api/admin/systems/:id` | Force up/degraded/down, latency, errorRate |
| POST | `/api/admin/flush/:id` | Wipe a downstream's own DB |
| POST | `/api/admin/restore` | Rehydrate Athena from the Ledger |

---

## Project layout

```
backend/
  src/
    connectors/    simulated Athena/Availity/PCOIL/MuleSoft/Salesforce + simulator
    db/            SteadyPulse Ledger: schema, repositories, versioning, audit, outbox
    health/        circuit breakers, health monitor, alerting, pre-flight
    orchestration/ referral saga + write-behind outbox processor
    ai/            LLM provider + clinical rule-engine referral assistant
    routes/        REST API + SSE
    data/          dummy patients, providers, facilities, ICD-10/CPT codes
frontend/
  src/             React dashboard (health board, control panel, AI studio)
```

> **Disclaimer:** the clinical suggestions are illustrative demo logic, not
> medical advice. A clinician reviews and approves every referral before
> submission.
```
