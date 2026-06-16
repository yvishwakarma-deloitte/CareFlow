# SteadyPulse — Resilient Referral Orchestration Platform

> A production-grade reference implementation that hardens healthcare referral and prior-authorization workflows across **Athena, Availity, PCOIL, MuleSoft, and Salesforce**.

SteadyPulse is a Backend-for-Frontend (BFF) orchestrator that sits between the React dashboard and a fragile mesh of downstream healthcare systems. It adds three mission-critical capabilities — each mapped to its own UI tab — that directly attack the pain points of real-world referral coordination.

| Tab | Pain Point | SteadyPulse Capability |
|-----|-----------|----------------------|
| **1 - System Status & Alerting** | Silent downstream failures discovered hours later | Live health probes, circuit breakers, proactive alerts, auth-chain visualization, and per-operation pre-flight readiness checks before staff start work |
| **2 - Persistent Records** | Destructive data wipes force manual re-creation of linked records | The **SteadyPulse Ledger** — one persistent, versioned, audit-trailed store that mirrors and links records from every system and survives downstream wipes (with live wipe/restore demo) |
| **3 - AI Referral Automation** | Manual referral coordination is a throughput ceiling | AI-assisted or manual referral drafting, human-in-the-loop review and editing, approval, then submission through a resilient saga with durable outbox |

AI suggestions use **Google Gemini** when `GEMINI_API_KEY` is set (OpenAI as fallback); otherwise a built-in deterministic clinical rule engine ensures the demo runs **fully offline**.

---

## Table of Contents

- [Architecture Overview](#architecture-overview)
- [High-Level System Diagram](#high-level-system-diagram)
- [The Referral Saga (The Money Path)](#the-referral-saga-the-money-path)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Configuration](#configuration)
  - [Running the Application](#running-the-application)
- [Feature Deep-Dives](#feature-deep-dives)
  - [Tab 1: System Status and Alerting](#tab-1-system-status-and-alerting)
  - [Tab 2: Persistent Records (The SteadyPulse Ledger)](#tab-2-persistent-records-the-steadypulse-ledger)
  - [Tab 3: AI Referral Automation](#tab-3-ai-referral-automation)
- [Backend Architecture](#backend-architecture)
  - [Downstream System Connectors](#downstream-system-connectors)
  - [Health Monitoring and Circuit Breakers](#health-monitoring-and-circuit-breakers)
  - [Pre-flight Readiness Engine](#pre-flight-readiness-engine)
  - [Event Bus and Real-Time SSE](#event-bus-and-real-time-sse)
  - [Referral Saga Orchestration](#referral-saga-orchestration)
  - [Transactional Outbox (Write-Behind Queue)](#transactional-outbox-write-behind-queue)
  - [AI and Clinical Rule Engine](#ai-and-clinical-rule-engine)
  - [AI Data Fixer](#ai-data-fixer)
  - [Database Backup and Rollback](#database-backup-and-rollback)
- [Frontend Architecture](#frontend-architecture)
  - [Component Hierarchy](#component-hierarchy)
  - [Real-Time Streaming](#real-time-streaming)
  - [API Client Layer](#api-client-layer)
- [Database Schema](#database-schema)
- [API Reference](#api-reference)
  - [Health and Systems](#health-and-systems)
  - [Pre-flight Checks](#pre-flight-checks)
  - [Patients, Providers, and Facilities](#patients-providers-and-facilities)
  - [AI Referral Drafting](#ai-referral-drafting)
  - [Referrals](#referrals)
  - [Audit and Outbox](#audit-and-outbox)
  - [Admin and Simulator Controls](#admin-and-simulator-controls)
- [Mock Services](#mock-services)
- [Seed Data](#seed-data)
- [Demo Script (4 Minutes)](#demo-script-4-minutes)
- [Environment Variables](#environment-variables)
- [Disclaimer](#disclaimer)

---

## Architecture Overview

SteadyPulse implements a **Backend-for-Frontend (BFF)** pattern: the React dashboard talks exclusively to the SteadyPulse orchestrator, which in turn manages all interactions with five downstream healthcare systems. This design gives the platform full control over resilience, observability, and data durability.

### Core Architectural Principles

1. **Fail-safe by default** — Every downstream call flows through a circuit breaker and is audit-logged. If a system is down, work is durably queued in the transactional outbox and auto-completes on recovery.
2. **Data never lost** — The SteadyPulse Ledger (SQLite) maintains a versioned, audit-trailed copy of every record. Even if a downstream system performs a destructive wipe, the Ledger retains all data and can rehydrate the downstream.
3. **Human-in-the-loop** — AI (or rule engine) suggestions are always presented as drafts. A clinician reviews, edits, and explicitly approves before any submission to downstream systems.
4. **Real-time observability** — Server-Sent Events (SSE) push every health change, alert, audit entry, referral update, and outbox event to the dashboard in real time.

---

## High-Level System Diagram

```
                ┌──────────────────────────────────────────────────────┐
   React  ────► │           SteadyPulse Orchestrator (BFF)             │
  dashboard     │                                                      │
   (SSE)        │  Health Monitor ── Circuit Breakers ── Alerting      │
                │  AI Referral Assistant (LLM / rule-engine)           │
                │  Referral Saga ── Transactional Outbox               │
                │  SteadyPulse Ledger (SQLite: versions/audit/links)   │
                └───────┬───────────┬───────────┬──────────────────────┘
                        │           │           │
             ┌──────────▼──┐  ┌─────▼─────┐  ┌──▼────────┐
             │   MuleSoft  │  │   PCOIL   │  │  (probes) │
             └───┬─────┬───┘  └─────┬─────┘  └───────────┘
                 │     │            │
          ┌──────▼─┐ ┌─▼────────┐ ┌─▼──────┐
          │Availity│ │Salesforce│ │ Athena │
          └────────┘ └──────────┘ └────────┘
```

The five downstream systems are **simulated in-process** (with optional standalone mock HTTP services). You can toggle any system to Up / Degraded / Down, or wipe its database live from the dashboard and watch SteadyPulse react in real time.

---

## The Referral Saga (The Money Path)

The critical referral submission follows a multi-step saga pattern:

```
Frontend → MuleSoft → Availity (eligibility + prior-auth) → Athena (write-back) → Frontend
```

**Saga Steps (in order):**

| # | Step Name | Target System | Description |
|---|-----------|---------------|-------------|
| 1 | Eligibility check | Availity | Verify patient coverage and procedure eligibility |
| 2 | Specialist verification | MuleSoft → Salesforce | Confirm specialist availability and acceptance |
| 3 | Prior-auth submission | MuleSoft → Availity | Submit the prior authorization request |
| 4 | Auth write-back to Athena | Athena | Record the authorization decision in the system of record |

Every step is recorded in the `saga_steps` table and the audit log with a correlation ID. If any system is unavailable mid-flight, the work is **durably queued in the outbox**, an alert fires, and it **auto-completes the moment the system recovers** — even across a full backend restart.

---

## Tech Stack

### Backend

| Technology | Purpose |
|-----------|---------|
| **Node.js 22+** | Runtime (tested on Node 26) |
| **TypeScript 5.7** | Type-safe backend code |
| **Express 4** | HTTP server and REST API routing |
| **node:sqlite** (built-in) | Zero-dependency SQLite via Node's built-in `DatabaseSync` — no native compilation |
| **Zod 3** | Request validation with schema-first approach |
| **tsx** | TypeScript execution and watch mode for development |
| **Server-Sent Events** | Real-time push to the frontend |
| **Google Gemini API** | Primary LLM provider for AI referral suggestions |
| **OpenAI API** | Fallback LLM provider |

### Frontend

| Technology | Purpose |
|-----------|---------|
| **React 18** | UI framework with functional components and hooks |
| **TypeScript 5.7** | Type-safe frontend code |
| **Vite 6** | Build tool with HMR and API proxying |
| **CSS (custom)** | Hand-crafted styles with CSS custom properties for theming |
| **EventSource API** | SSE client for real-time streaming |

### Data Storage

| Store | Type | Purpose |
|-------|------|---------|
| **SteadyPulse Ledger** | SQLite (persistent on disk) | Durable, versioned, audit-trailed record store |
| **Athena Store** | In-memory `Map` | Volatile patient/order data (simulates Athena's own DB) |
| **Salesforce Store** | In-memory `Map` | Volatile specialist data (simulates Salesforce's own DB) |
| **Availity Store** | In-memory `Map` | Volatile authorization data (simulates Availity's own DB) |

---

## Project Structure

```
CareFlow/
├── backend/
│   ├── package.json                 # Dependencies: express, cors, zod, tsx, typescript
│   ├── tsconfig.json                # TypeScript config (ES2022, NodeNext modules)
│   ├── .env.example                 # Environment variable template
│   └── src/
│       ├── server.ts                # Express app bootstrap, CORS, route mounting
│       ├── config.ts                # Environment config + AI provider detection
│       ├── types.ts                 # Shared domain types (SystemId, ReferralStatus, etc.)
│       ├── mock-services.ts         # Standalone mock HTTP servers (ports 4001–4005)
│       │
│       ├── ai/                      # AI & clinical intelligence
│       │   ├── llm.ts               # LLM abstraction (Gemini → OpenAI → null)
│       │   ├── referralAssistant.ts # Referral suggestion engine (LLM + rule fallback)
│       │   ├── clinicalRules.ts     # Deterministic clinical rule knowledge base
│       │   └── dataFixer.ts         # AI-powered patient data quality fixer
│       │
│       ├── connectors/              # Downstream system adapters
│       │   ├── base.ts              # Unified callSystem() with circuit breaker + audit
│       │   ├── simulator.ts         # System descriptors, sim state, failure injection
│       │   ├── stores.ts            # Volatile in-memory stores for each system
│       │   ├── athena.ts            # Athena connector (patients, orders, auth write-back)
│       │   ├── availity.ts          # Availity connector (eligibility, prior-auth)
│       │   ├── mulesoft.ts          # MuleSoft connector (integration bus)
│       │   ├── pcoil.ts             # PCOIL connector (patient integration layer)
│       │   └── salesforce.ts        # Salesforce connector (specialist data)
│       │
│       ├── db/                      # Data layer
│       │   ├── schema.ts            # Full SQLite DDL (12 tables, 10 indexes)
│       │   ├── database.ts          # SQLite connection management (WAL mode)
│       │   ├── ledger.ts            # CRUD for all entities, versioning, links, audit, outbox
│       │   ├── referrals.ts         # Referral-specific operations
│       │   └── backup.ts            # Database backup and restore
│       │
│       ├── health/                  # Health monitoring subsystem
│       │   ├── monitor.ts           # Periodic health probes, transition alerts, recovery
│       │   ├── circuitBreaker.ts    # Per-system circuit breaker (closed/open/half-open)
│       │   └── preflight.ts         # Pre-flight readiness checks per business action
│       │
│       ├── orchestration/           # Saga & outbox
│       │   ├── referralSaga.ts      # Multi-step referral authorization saga
│       │   └── outbox.ts            # Transactional outbox processor with backoff
│       │
│       ├── events/
│       │   └── bus.ts               # Central in-process event bus (EventEmitter)
│       │
│       ├── routes/
│       │   ├── api.ts               # All REST endpoints (Router)
│       │   └── sse.ts               # Server-Sent Events handler
│       │
│       └── data/
│           └── seed.ts              # Seed data (6 patients, 7 providers, 3 facilities)
│
├── frontend/
│   ├── package.json                 # Dependencies: react, react-dom, vite
│   ├── tsconfig.json                # TypeScript config (ES2022, React JSX)
│   ├── vite.config.ts               # Vite config with API proxy to backend
│   └── src/
│       ├── main.tsx                 # React entry point
│       ├── App.tsx                  # Root component with tab navigation and SSE wiring
│       ├── api.ts                   # Type-safe API client (fetch wrappers)
│       ├── useStream.ts             # SSE hook with auto-reconnect
│       ├── styles.css               # Complete application styles
│       └── components/
│           ├── SystemBoard.tsx       # Live health cards with latency sparklines
│           ├── AuthChain.tsx         # Authorization & data chain visualization
│           ├── ReadinessPanel.tsx    # Per-operation readiness status
│           ├── ActivityFeed.tsx      # Real-time event feed (alerts + audit)
│           ├── PatientsLedger.tsx    # Patient list with version history, links, AI fix
│           ├── OutboxPanel.tsx       # Write-behind queue visualization
│           ├── AuditTrail.tsx        # Full audit trail with filtering
│           ├── ReferralStudio.tsx    # AI/manual referral drafting with review UI
│           └── ReferralList.tsx      # Referral pipeline with saga step visualization
│
└── README.md
```

---

## Getting Started

### Prerequisites

- **Node.js 22+** (tested on Node 26). The built-in `node:sqlite` module requires Node 22+.
- **npm** (comes with Node.js)
- No database server needed — SQLite is built into Node.js.
- No AI API keys needed for basic functionality — the clinical rule engine works offline.

### Installation

```bash
# Clone the repository
git clone <repository-url>
cd CareFlow

# Install backend dependencies
cd backend
npm install

# Install frontend dependencies
cd ../frontend
npm install
```

### Configuration

Copy the environment template and optionally add AI API keys:

```bash
cd backend
cp .env.example .env
```

Edit `.env` to configure:

```env
# Server port (default: 4000)
PORT=4000

# AI provider — set ONE of these for LLM-powered suggestions:
GEMINI_API_KEY=your-gemini-key        # Preferred: Google Gemini
GEMINI_MODEL=gemini-1.5-flash         # Default model

OPENAI_API_KEY=your-openai-key        # Fallback: OpenAI
OPENAI_MODEL=gpt-4o-mini              # Default model

# If neither key is set, the deterministic clinical rule engine is used (fully offline).

# Health probe interval (default: 4000ms)
HEALTH_POLL_INTERVAL_MS=4000

# Outbox drain interval (default: 3000ms)
OUTBOX_INTERVAL_MS=3000

# SQLite file path (default: ./steadypulse.db)
STEADYPULSE_DB=./steadypulse.db
```

### Running the Application

Open **three terminals**:

```bash
# Terminal 1 — Mock downstream services (ports 4001–4005)
cd backend
npm run mock-services

# Terminal 2 — Backend API server (http://localhost:4000)
cd backend
npm run dev

# Terminal 3 — Frontend dev server (http://localhost:5173)
cd frontend
npm run dev
```

Open **http://localhost:5173** in your browser.

> **Minimal setup (two terminals):** The backend works without the mock services — the health monitor will simply report all systems as down (connection refused), and the outbox will queue work. To see the full resilience demo with live health status, run the mock services.

> **Reset state:** Delete `backend/steadypulse.db` and restart the backend for a pristine demo, or call `POST /api/admin/reseed`.

---

## Feature Deep-Dives

### Tab 1: System Status and Alerting

This tab provides complete real-time visibility into the health of all five downstream systems.

**Components:**

- **System Board** — Five cards showing live status for Athena, Availity, PCOIL, MuleSoft, and Salesforce. Each card displays:
  - Current status indicator (UP / DEGRADED / DOWN) with color coding
  - Latency sparkline chart (last 24 probe results)
  - Circuit breaker state (closed / open / half-open)
  - Success ratio percentage
  - System role description
  - Dependency chain information
  - Port number and last error details

- **Authorization & Data Chain** — Three flow diagrams showing how data moves through the system:
  - *Specialist Details:* Salesforce → MuleSoft → SteadyPulse
  - *Patient Details:* Athena → PCOIL → SteadyPulse
  - *Authorization Submission:* SteadyPulse → MuleSoft → Availity → Athena
  - Each node shows real-time health status

- **Readiness Panel** — Pre-flight checks for five business operations:
  - Create patient (requires: PCOIL, Athena)
  - Find specialist (requires: MuleSoft, Salesforce)
  - Eligibility check (requires: PCOIL, Athena)
  - Submit referral (requires: MuleSoft, Availity, Athena)
  - Auth follow-up (requires: MuleSoft, Availity)

- **Activity Feed** — Live stream of alerts and audit events, auto-populated via SSE

### Tab 2: Persistent Records (The SteadyPulse Ledger)

This tab demonstrates the "data durability" capability — records survive downstream wipes and outages.

**Components:**

- **Patient Ledger** — Expandable list of all patients showing:
  - Name, MRN, version number, source system
  - Clinical conditions as tags
  - Expandable detail view with:
    - Live Athena availability check (shows "unavailable" with Ledger copy intact when Athena is down)
    - Address, medications, allergies, vaccinations
    - Cross-system entity links (Athena MRN, PCOIL ID, etc.)
    - Complete version history with change reasons and timestamps

- **AI Data Fix** — One-click workflow to improve patient data quality:
  - Creates a database backup before any changes
  - Runs AI (LLM or rule engine) to fix/complete each patient record
  - Shows diff view: field-by-field before/after comparison
  - Auto-rollback on any error
  - Manual rollback button available

- **Outbox Panel** — Visualization of the transactional write-behind queue:
  - Pending, processing, done, and failed item counts
  - Individual queue items with target system, status, attempts, and errors

- **Audit Trail** — Complete audit log with filtering by correlation ID

### Tab 3: AI Referral Automation

This tab is the referral workflow hub — from AI-assisted drafting through human review to resilient submission.

**Components:**

- **Referral Coordinator (Studio)** — The drafting interface:
  - Pre-flight banner showing system readiness for referral submission
  - Patient selection list with condition chips
  - Duplicate detection: patients with active referrals are greyed out
  - "Draft Referral" button triggers AI/rule-engine suggestion
  - Review panel showing:
    - AI confidence score and source (Gemini / OpenAI / Clinical engine)
    - AI rationale explaining the recommendation
    - Suggested specialty, provider, and facility
    - ICD-10 diagnosis codes and CPT procedure codes
    - Urgency level and clinical notes
  - Edit mode: modify any field (provider, facility, codes, urgency, notes)
  - Approve & Submit: triggers the resilient saga via the outbox
  - Discard option to abandon the draft

- **Referral List** — Pipeline view of all referrals:
  - Status pill with color coding for each referral state
  - Saga step visualization: Eligibility → Specialist → Prior-auth → Write-back
  - Each step shows status (pending / running / ok / queued / error)
  - Edit and re-approve for referrals in reviewable states

---

## Backend Architecture

### Downstream System Connectors

Every downstream interaction is routed through a unified **`callSystem()`** function (`connectors/base.ts`) that provides three layers:

1. **Circuit breaker gate** — If the circuit is open, the call fails fast with `SystemUnavailableError` instead of hammering a dead service.
2. **Failure simulation** — Configurable latency injection and error rates per system.
3. **Audit logging** — Every call (success or failure) is recorded in the audit log with a correlation ID.

**System Dependency Graph:**

```
Athena      ← standalone (patients, orders, auth write-back)
Availity    ← standalone (eligibility, prior-auth)
Salesforce  ← standalone (specialist master data)
PCOIL       ← depends on Athena (patient integration layer)
MuleSoft    ← depends on Availity + Salesforce + Athena (integration bus)
```

Each connector module wraps domain-specific operations:

- **`athena.ts`** — `getPatient()`, `listPatients()`, `listOrders()`, `writeAuthStatus()`
- **`availity.ts`** — `checkEligibility()`, `submitPriorAuth()`, `getAuth()`
- **`mulesoft.ts`** — `getSpecialistDetails()`, `submitAuthorization()` (fans out to Salesforce and Availity)
- **`pcoil.ts`** — `getPatientWithOrders()`, `listPatients()` (internally calls Athena)
- **`salesforce.ts`** — `listSpecialists()`, `findSpecialistsBySpecialty()`, `getSpecialist()`

### Health Monitoring and Circuit Breakers

**Health Monitor** (`health/monitor.ts`):
- Probes each mock service's `/health` endpoint every 5 seconds (configurable)
- Uses `AbortController` with a 4-second timeout per probe
- Derives system status from probe results and circuit breaker state:
  - **UP** — probe passes and circuit is not stressed
  - **DEGRADED** — circuit success ratio drops below 60%
  - **DOWN** — probe fails or circuit is open
- Publishes `health` events to the event bus on every probe
- On state transitions:
  - **DOWN** — Fires critical alert, notifies cascading dependents
  - **DEGRADED** — Fires warning alert
  - **RECOVERED** — Resolves open alerts, expedites queued outbox items

**Circuit Breaker** (`health/circuitBreaker.ts`):
- One breaker per downstream system
- **Failure threshold:** 3 consecutive failures open the circuit
- **Cooldown:** 8 seconds before transitioning to half-open
- **Rolling window:** Last 20 calls tracked for success ratio
- States: `closed` → `open` → `half-open` → `closed`

### Pre-flight Readiness Engine

**Pre-flight** (`health/preflight.ts`) maps each business action to the systems it depends on and checks their health before the user starts work:

| Action | Required Systems |
|--------|-----------------|
| Create patient | PCOIL, Athena |
| Find specialist | MuleSoft, Salesforce |
| Eligibility check | PCOIL, Athena |
| Submit referral | MuleSoft, Availity, Athena |
| Auth follow-up | MuleSoft, Availity |

The result includes:
- `ok` — All dependencies healthy
- `canProceed` — Always true (the saga queues work safely even when systems are down)
- `blocking` — Which systems are down
- `degraded` — Which systems are slow
- `message` — Human-readable status description

### Event Bus and Real-Time SSE

**Event Bus** (`events/bus.ts`):
- Central `EventEmitter` with unlimited listener capacity
- Typed events: `health`, `alert`, `audit`, `referral`, `outbox`, `system`
- Every subsystem publishes to the bus: health monitor, audit logger, referral CRUD, outbox processor

**SSE Handler** (`routes/sse.ts`):
- Single endpoint: `GET /api/stream`
- Sends `event: <type>\ndata: <json>\n\n` for each bus event
- 15-second keepalive pings
- Clean connection teardown on client disconnect

**Frontend SSE Client** (`useStream.ts`):
- React hook wrapping `EventSource`
- Listens for all 6 event types
- Auto-reconnects with 2-second delay on connection loss
- Ref-based handler to avoid effect re-subscriptions

### Referral Saga Orchestration

**Referral Saga** (`orchestration/referralSaga.ts`):

The saga is **resumable and idempotent**. Progress is persisted in the referral record (`authId`, `athenaStatus`) and in `saga_steps`, so the outbox processor can call it repeatedly until every downstream is healthy.

**Execution flow:**

```
1. Check if auth already exists (resume support)
2. Eligibility check → Availity
3. Specialist verification → MuleSoft → Salesforce
4. Prior-auth submission → MuleSoft → Availity
   ├── Approved → update referral status to auth_approved
   └── Denied → update referral status to auth_denied
5. Auth write-back → Athena
6. Final status: completed or auth_denied
```

**Error handling:**
- `SystemUnavailableError` → Saga step marked as "queued", referral status set to "queued", warning alert fired
- Other errors → Referral marked as "failed", error audit entry created

### Transactional Outbox (Write-Behind Queue)

**Outbox Processor** (`orchestration/outbox.ts`):

The outbox is the durability guarantee. Every referral submission is written to the `outbox` table first, then the processor drains it asynchronously.

- **Polling interval:** Every 3 seconds (configurable)
- **Backoff:** Exponential with cap — `min(12s, 1.5s × 2^attempts)` up to 3 doublings
- **Max attempts:** 50 per item (configurable per enqueue)
- **Recovery acceleration:** When a downstream recovers, all queued items are fast-forwarded to `now` so they execute on the next drain cycle instead of waiting out backoff timers
- **Mutual exclusion:** `draining` flag prevents concurrent processing

**Outbox Item Lifecycle:**

```
pending → processing → done       (happy path)
pending → processing → pending    (system still down, reschedule with backoff)
pending → processing → failed     (max attempts exceeded)
```

### AI and Clinical Rule Engine

**LLM Abstraction** (`ai/llm.ts`):
- Provider detection at startup: Gemini → OpenAI → rule engine
- Uses native `fetch` — no SDK dependencies
- `chatJson()` function returns parsed JSON from either LLM
- Gemini: `generativelanguage.googleapis.com` with `responseMimeType: "application/json"`
- OpenAI: `api.openai.com/v1/chat/completions` with `response_format: { type: "json_object" }`
- Temperature 0.2 for deterministic clinical output

**Referral Assistant** (`ai/referralAssistant.ts`):
- `suggestReferral()` — Main entry point, returns a `ReferralSuggestion`
- LLM mode: Sends patient profile + available providers/facilities to the LLM with a clinical system prompt
- Rule engine mode: Pattern-matches patient conditions against the clinical rule base

**Clinical Rule Base** (`ai/clinicalRules.ts`):
- Six condition-specific rules covering:

| Condition Keywords | Specialty | Urgency | Example ICD-10 | Example CPT |
|-------------------|-----------|---------|----------------|-------------|
| diabetes, hyperglycemia, a1c | Endocrinology | Routine | E11.9, E11.65 | 83036, 99244 |
| coronary, cad, angina, chest pain | Cardiology | Urgent | I25.10, R07.9 | 93000, 93306 |
| copd, asthma, dyspnea, pulmonary | Pulmonology | Urgent | J44.9, R06.02 | 94060, 94010 |
| ckd, chronic kidney, renal, egfr | Nephrology | Routine | N18.3, N18.4 | 82565, 80069 |
| breast mass, mammogram, oncology | Oncology | STAT | N63.0, R59.9 | 77067, 19083 |
| low back pain, radiculopathy, sciatica | Orthopedics | Routine | M54.16, M51.26 | 72148, 20610 |

- Default fallback: Internal Medicine with general examination codes
- Confidence scoring: 0.9 (condition matched + provider found), 0.75 (matched, no provider), 0.5 (default)
- Automatic provider/facility matching based on specialty

### AI Data Fixer

**Data Fixer** (`ai/dataFixer.ts`):

A workflow for batch-improving patient data quality:

1. **Backup** — Automatically creates a database backup before any changes
2. **Fix** — For each patient, either:
   - *LLM mode:* Sends current data to LLM with clinical data quality rules
   - *Rule engine mode:* Applies deterministic fixes:
     - Date normalization (→ YYYY-MM-DD)
     - Phone normalization (→ (XXX) XXX-XXXX)
     - Address field completion
     - Condition-appropriate medication additions
     - Age-appropriate vaccination recommendations (65+, 50-64, 18-49 brackets)
3. **Diff** — Computes field-by-field changes for audit and display
4. **Persist** — Updates the Ledger and creates version/audit entries
5. **Hydrate** — Re-pushes fixed data to downstream Athena store
6. **Rollback** — On any error, automatically restores from backup

### Database Backup and Rollback

**Backup System** (`db/backup.ts`):
- File-based backup: `steadypulse.db` → `steadypulse.backup.db`
- `createBackup()` — Full file copy
- `restoreFromBackup()` — Restore from backup file
- `hasBackup()` — Check if backup exists
- `removeBackup()` — Clean up backup file
- `reconnect()` — Required after restore to refresh WAL/SHM handles

---

## Frontend Architecture

### Component Hierarchy

```
App
├── Header (brand, summary stats, AI badge)
├── Tab Navigation (3 tabs)
│
├── Tab 1: System Status & Alerting
│   ├── SystemBoard (5 system health cards with sparklines)
│   ├── AuthChain (3 authorization/data chain diagrams)
│   ├── ReadinessPanel (5 business operation readiness checks)
│   └── ActivityFeed (real-time alert + audit stream)
│
├── Tab 2: Persistent Records
│   ├── PatientsLedger (patient list, detail, version history, AI fix)
│   ├── OutboxPanel (write-behind queue status)
│   └── AuditTrail (full audit log with filtering)
│
└── Tab 3: AI Referral Automation
    ├── ReferralStudio (draft, review, edit, approve workflow)
    └── ReferralList (pipeline with saga step visualization)
```

### Real-Time Streaming

The frontend maintains a persistent SSE connection via the `useStream` hook:

| Event Type | Frontend Action |
|-----------|----------------|
| `health` | Update individual system card inline |
| `system` | Trigger full health + readiness refresh |
| `alert` | Push to activity feed, refresh summary |
| `audit` | Trigger audit trail refresh, push to feed |
| `referral` | Refresh referral list |
| `outbox` | Refresh outbox panel and referral list |

All refreshes are **throttled** (200ms–1000ms depending on event type) to prevent UI flicker during bursts.

### API Client Layer

The `api.ts` module provides a type-safe wrapper around every backend endpoint:

```typescript
api.summary()                    // Dashboard counters
api.health()                     // System health with history
api.patients()                   // Patient list from Ledger
api.patient(id)                  // Patient detail + live Athena check
api.providers() / facilities()   // Master data
api.referrals()                  // All referrals with saga steps
api.aiDraft(patientId)           // Trigger AI draft
api.createManualReferral(body)   // Manual referral creation
api.patchReferral(id, patch)     // Edit referral
api.approve(id)                  // Human approval → resilient submit
api.outbox()                     // Outbox items + stats
api.audit(limit)                 // Audit trail
api.preflightAll()               // All readiness checks
api.setSystem(id, body)          // Simulator control
api.flush(id)                    // Wipe a system's DB
api.restore()                    // Rehydrate from Ledger
api.aiFix()                      // AI data quality fix
api.backup()                     // Create DB backup
api.rollback()                   // Restore from backup
```

---

## Database Schema

The SteadyPulse Ledger uses **12 tables** in SQLite with WAL mode enabled:

### Entity Tables

| Table | Purpose | Key Columns |
|-------|---------|-------------|
| `patients` | Patient master records | id, source_system, mrn, name, data (JSON), version |
| `providers` | Specialist provider records | id, source_system, npi, name, specialty, data (JSON), version |
| `facilities` | Healthcare facility records | id, source_system, name, data (JSON), version |
| `orders` | Clinical orders | id, patient_id, source_system, description, data (JSON), version |
| `referrals` | Referral records with status tracking | id, patient_id, provider_id, facility_id, status, payload (JSON), auth_id, athena_status, version |

### System Tables

| Table | Purpose | Key Columns |
|-------|---------|-------------|
| `entity_versions` | Immutable version history for all entities | entity_type, entity_id, version, snapshot (JSON), change_reason, actor |
| `entity_links` | Cross-system identity mapping | entity_type, careflow_id, system, external_id |
| `audit_log` | Complete audit trail | actor, action, entity_type, entity_id, system, status, correlation_id, detail |
| `outbox` | Transactional write-behind queue | target_system, operation, payload, status, attempts, max_attempts, next_attempt_at, correlation_id |
| `alerts` | System alerts with resolution tracking | severity, system, type, message, resolved, resolved_at |
| `health_checks` | Health probe history | system, status, latency_ms, detail |
| `saga_steps` | Referral saga step tracking | referral_id, name, system, status, attempts, seq |

### Key Design Principles

1. **Every entity table has `version` and `updated_at`** — supports optimistic concurrency
2. **`entity_versions` stores full snapshots** — immutable history, never destructively updated
3. **`entity_links` maps cross-system IDs** — e.g., patient in Ledger ↔ MRN in Athena
4. **`outbox` uses `next_attempt_at`** — enables exponential backoff scheduling
5. **`audit_log` uses `correlation_id`** — trace a single referral across all systems
6. **All indexes are on hot query paths** — timestamps DESC for recency, correlation IDs for tracing

---

## API Reference

### Health and Systems

| Method | Endpoint | Description | Response |
|--------|----------|-------------|----------|
| GET | `/api/health` | Per-system health with probe history | `{ systems: HealthSnapshot[] }` |
| GET | `/api/systems` | System descriptors + sim state + health | `{ systems, llmAvailable, aiProvider }` |
| GET | `/api/alerts` | Alert list (query `?open=1` for unresolved) | `{ alerts: Alert[] }` |
| POST | `/api/alerts/:system/resolve` | Manually resolve alerts for a system | `{ ok: true }` |
| GET | `/api/stream` | SSE endpoint for real-time events | Event stream: health, alert, audit, referral, outbox, system |

### Pre-flight Checks

| Method | Endpoint | Description | Response |
|--------|----------|-------------|----------|
| GET | `/api/preflight` | All operation readiness checks | `{ operations: PreflightResult[] }` |
| GET | `/api/preflight/:action` | Single operation readiness | `{ action, ok, canProceed, blocking, degraded, message }` |

### Patients, Providers, and Facilities

| Method | Endpoint | Description | Response |
|--------|----------|-------------|----------|
| GET | `/api/patients` | All patients from the Ledger | `{ patients: Patient[] }` |
| GET | `/api/patients/:id` | Patient detail + live Athena check + versions + links | `{ patient, orders, live, liveError, versions, links }` |
| GET | `/api/providers` | All providers | `{ providers: Provider[] }` |
| GET | `/api/facilities` | All facilities | `{ facilities: Facility[] }` |

### AI Referral Drafting

| Method | Endpoint | Description | Request Body | Response |
|--------|----------|-------------|-------------|----------|
| POST | `/api/ai/suggest` | Get AI suggestion without creating referral | `{ patientId }` | `{ suggestion: ReferralSuggestion }` |
| POST | `/api/ai/draft` | Generate AI draft AND persist as pending referral | `{ patientId }` | `{ referral, suggestion }` |

### Referrals

| Method | Endpoint | Description | Request Body | Response |
|--------|----------|-------------|-------------|----------|
| GET | `/api/referrals` | List all referrals with saga steps | — | `{ referrals: Referral[] }` |
| GET | `/api/referrals/:id` | Referral detail + steps + audit + versions | — | `{ referral, steps, audit, versions, links }` |
| POST | `/api/referrals` | Create manual referral (no AI) | `{ patientId, providerId?, facilityId?, urgency, clinicalNotes, diagnosisCodes, procedureCodes }` | `{ referral }` |
| PATCH | `/api/referrals/:id` | Edit referral fields | `{ diagnosisCodes?, procedureCodes?, providerId?, facilityId?, urgency?, clinicalNotes? }` | `{ referral }` |
| POST | `/api/referrals/:id/approve` | Human approval → resilient submission via outbox | `{}` | `{ ok, referralId, outboxItem }` |

**Referral Status Lifecycle:**

```
draft ──────────────────┐
ai_suggested ───────────┤
                        ▼
                  pending_review ──► approved ──► submitting ──┬──► auth_approved ──► completed
                        ▲                                      │
                        │                                      ├──► auth_denied
                        │                                      │
                        │                                      └──► queued (auto-retry)
                        │                                              │
                        │                                              └──► completed (on recovery)
                        │
                  failed (can re-approve)
```

### Audit and Outbox

| Method | Endpoint | Description | Response |
|--------|----------|-------------|----------|
| GET | `/api/audit` | Audit trail (query `?limit=N&correlationId=X`) | `{ audit: AuditEntry[] }` |
| GET | `/api/outbox` | Outbox items + statistics | `{ items: OutboxItem[], stats: { pending, processing, done, failed } }` |
| GET | `/api/summary` | Dashboard counters | `{ patients, providers, facilities, referrals, openAlerts, outbox, llmAvailable, aiProvider }` |

### Admin and Simulator Controls

| Method | Endpoint | Description | Request Body | Response |
|--------|----------|-------------|-------------|----------|
| POST | `/api/admin/systems/:id` | Force system state (up/degraded/down), inject latency/errors | `{ forced?, latencyMs?, errorRate? }` | `{ ok, sim }` |
| POST | `/api/admin/flush/:id` | Wipe a downstream system's volatile DB | `{}` | `{ ok, wiped, message }` |
| POST | `/api/admin/restore` | Rehydrate Athena from the Ledger | `{}` | `{ ok, patients, message }` |
| POST | `/api/admin/reseed` | Full re-seed of all data | `{}` | `{ ok, patients }` |
| GET | `/api/admin/backup-status` | Check if DB backup exists | — | `{ exists, ts, sizeBytes }` |
| POST | `/api/admin/backup` | Create database backup | `{}` | `{ ok, path, ts, sizeBytes }` |
| POST | `/api/admin/ai-fix` | Run AI data quality fix on all patients | `{}` | `{ success, source, backup, patients[], totalFixed, totalUnchanged, totalErrors, rolledBack }` |
| POST | `/api/admin/rollback` | Restore database from backup | `{}` | `{ ok, restored, ts, message }` |

---

## Mock Services

The `mock-services.ts` script starts five standalone HTTP servers that simulate the downstream healthcare systems:

| Service | Port | Behavior |
|---------|------|----------|
| Athena | 4001 | Responds to `/health` with configurable latency (10–70ms) |
| Availity | 4002 | Same as above |
| PCOIL | 4003 | Same as above |
| Salesforce | 4004 | Same as above |
| MuleSoft | 4005 | Same as above |

**Failure simulation:** Each service has a 35% chance of going down every 20–60 seconds. When down, it responds with HTTP 503 after a 2–4 second delay (simulating timeout). It auto-recovers after 10–25 seconds.

Run with:
```bash
cd backend
npm run mock-services
```

---

## Seed Data

The application ships with realistic demo data:

### Patients (6)

| Name | MRN | Key Conditions | Mapped Specialty |
|------|-----|---------------|-----------------|
| Maria Gonzalez | MRN-100231 | Type 2 Diabetes, Hyperglycemia, Obesity | Endocrinology |
| James Whitfield | MRN-100884 | Coronary Artery Disease, Angina, Hypertension | Cardiology |
| Aisha Rahman | MRN-101552 | COPD, Chronic dyspnea | Pulmonology |
| Robert Chen | MRN-102310 | CKD stage 3, Declining eGFR, Type 2 Diabetes | Nephrology |
| Linda Park | MRN-103998 | Palpable breast mass, Family history breast cancer | Oncology |
| David Okafor | MRN-104461 | Lumbar radiculopathy, Chronic low back pain, Sciatica | Orthopedics |

### Providers (7)

| Provider | NPI | Specialty | Facility |
|----------|-----|-----------|----------|
| Dr. Sarah Mitchell | 1295847362 | Endocrinology | Bluegrass Specialty Center - North |
| Dr. Anthony Russo | 1487263514 | Cardiology | Riverbend Medical Group |
| Dr. Emily Foster | 1376519284 | Pulmonology | Riverbend Medical Group |
| Dr. Rajesh Patel | 1564738291 | Nephrology | Cumberland Health Specialists |
| Dr. Karen Sloane | 1659283746 | Oncology | Bluegrass Specialty Center - North |
| Dr. Marcus Lee | 1748392015 | Orthopedics | Cumberland Health Specialists |
| Dr. Olivia Bennett | 1837465029 | Internal Medicine | Riverbend Medical Group |

### Facilities (3)

| Facility | Location |
|----------|----------|
| Bluegrass Specialty Center - North | Louisville, KY |
| Riverbend Medical Group | Cincinnati, OH |
| Cumberland Health Specialists | Nashville, TN |

---

## Demo Script (4 Minutes)

1. **Healthy baseline (Tab 1).** All five systems green, live latency sparklines, circuit = closed, auth-chain healthy, all operations "Ready."

2. **AI drafts a referral (Tab 3).** Select a patient (e.g., *James Whitfield* — coronary disease). Click **Draft Referral**. The AI agent proposes specialty, ICD-10 + CPT codes, provider, facility, urgency, and clinical notes with a confidence score.

3. **Human-in-the-loop.** Edit the provider or notes if desired, then click **Approve & Submit**. Watch the saga steps turn green: Eligibility → Specialist → Prior-auth → Athena write-back.

4. **Cause an outage (Tab 1).** Note the mock services — one will naturally go down, or observe the DOWN state when it occurs. A critical alert fires instantly; readiness flips to "Blocked" and the pre-flight banner warns.

5. **Resilience (Tab 3).** While a system is down, approve another referral. It goes **queued** (not failed) and lands in the durable outbox (visible in Tab 2). When the system recovers, the queued referral **auto-completes** within seconds.

6. **Survive a wipe (Tab 2).** If running with the admin panel, wipe Athena's DB. The Ledger still shows all patients (expand one — "unavailable in Athena, Ledger copy intact"). Restore from Ledger to rehydrate.

7. **Survive a restart.** Queue a referral with a system down, restart the backend. On boot the outbox drains and the referral completes.

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `4000` | Backend HTTP server port |
| `STEADYPULSE_DB` / `CAREFLOW_DB` | `./steadypulse.db` | SQLite database file path |
| `GEMINI_API_KEY` | *(empty)* | Google Gemini API key (preferred AI provider) |
| `GEMINI_MODEL` | `gemini-1.5-flash` | Gemini model to use |
| `OPENAI_API_KEY` | *(empty)* | OpenAI API key (fallback AI provider) |
| `OPENAI_MODEL` | `gpt-4o-mini` | OpenAI model to use |
| `HEALTH_POLL_INTERVAL_MS` | `5000` | Health probe frequency in milliseconds |
| `HEALTH_PROBE_TIMEOUT_MS` | `4000` | Individual probe timeout in milliseconds |
| `OUTBOX_INTERVAL_MS` | `3000` | Outbox drain frequency in milliseconds |
| `ATHENA_PORT` | `4001` | Mock Athena service port |
| `AVAILITY_PORT` | `4002` | Mock Availity service port |
| `PCOIL_PORT` | `4003` | Mock PCOIL service port |
| `SALESFORCE_PORT` | `4004` | Mock Salesforce service port |
| `MULESOFT_PORT` | `4005` | Mock MuleSoft service port |

---

## Disclaimer

The clinical suggestions, ICD-10 codes, CPT codes, and medical logic in this application are **illustrative demo logic only and do not constitute medical advice**. A licensed clinician always reviews and approves every referral before submission. This is a technology demonstration of resilient orchestration patterns, not a certified clinical decision support system.
