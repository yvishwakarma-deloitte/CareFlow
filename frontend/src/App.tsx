import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  type Alert,
  type HealthSystem,
  type OutboxItem,
  type Patient,
  type Referral,
} from "./api.ts";
import { ActivityFeed, type FeedEntry } from "./components/ActivityFeed.tsx";
import { AuditTrail } from "./components/AuditTrail.tsx";
import { AuthChain } from "./components/AuthChain.tsx";
import { OutboxPanel } from "./components/OutboxPanel.tsx";
import { PatientsLedger } from "./components/PatientsLedger.tsx";
import { ReadinessPanel } from "./components/ReadinessPanel.tsx";
import { ReferralList } from "./components/ReferralList.tsx";
import { ReferralStudio } from "./components/ReferralStudio.tsx";
import { SystemBoard } from "./components/SystemBoard.tsx";
import { useStream } from "./useStream.ts";

const TABS = [
  { id: "status", title: "System Status & Alerting", sub: "Real-time health + proactive alerts" },
  { id: "records", title: "Persistent Records", sub: "Versioned ledger that survives outages" },
  { id: "ai", title: "AI Referral Automation", sub: "Draft, review & submit resiliently" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export default function App() {
  const [tab, setTab] = useState<TabId>("status");
  const [systems, setSystems] = useState<HealthSystem[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [providers, setProviders] = useState<any[]>([]);
  const [facilities, setFacilities] = useState<any[]>([]);
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [outbox, setOutbox] = useState<{ items: OutboxItem[]; stats: Record<string, number> }>({
    items: [],
    stats: {},
  });
  const [feed, setFeed] = useState<FeedEntry[]>([]);
  const [summary, setSummary] = useState<any>({});
  const [operations, setOperations] = useState<any[]>([]);
  const [auditTick, setAuditTick] = useState(0);

  const pushFeed = useCallback((entry: FeedEntry) => {
    setFeed((prev) => [entry, ...prev].slice(0, 60));
  }, []);

  const refetchHealth = () => api.health().then((r) => setSystems(r.systems)).catch(() => {});
  const refetchReferrals = () => api.referrals().then((r) => setReferrals(r.referrals)).catch(() => {});
  const refetchOutbox = () => api.outbox().then(setOutbox).catch(() => {});
  const refetchPatients = () => api.patients().then((r) => setPatients(r.patients)).catch(() => {});
  const refetchSummary = () => api.summary().then(setSummary).catch(() => {});
  const refetchOps = () => api.preflightAll().then((r) => setOperations(r.operations)).catch(() => {});

  useEffect(() => {
    refetchHealth();
    refetchReferrals();
    refetchOutbox();
    refetchPatients();
    refetchSummary();
    refetchOps();
    api.providers().then((r) => setProviders(r.providers)).catch(() => {});
    api.facilities().then((r) => setFacilities(r.facilities)).catch(() => {});
    api.alerts().then((r) =>
      setFeed(
        r.alerts.slice(0, 20).map((a: Alert) => ({
          id: a.id,
          kind: "alert" as const,
          ts: a.ts,
          severity: a.severity,
          label: a.system,
          message: a.message,
        })),
      ),
    );
  }, []);

  const timers = useRef<Record<string, any>>({});
  const throttle = (key: string, fn: () => void, ms = 600) => {
    if (timers.current[key]) return;
    timers.current[key] = setTimeout(() => {
      timers.current[key] = null;
      fn();
    }, ms);
  };

  useStream((type, payload) => {
    if (type === "health") {
      setSystems((prev) => prev.map((s) => (s.system === payload.system ? { ...s, ...payload } : s)));
      throttle("ops", refetchOps, 800);
    } else if (type === "system") {
      throttle("health", refetchHealth, 200);
      throttle("ops", refetchOps, 400);
    } else if (type === "alert") {
      pushFeed({
        id: payload.id,
        kind: "alert",
        ts: payload.ts,
        severity: payload.severity,
        label: payload.system,
        message: payload.message,
      });
      throttle("summary", refetchSummary, 800);
    } else if (type === "audit") {
      throttle("audittick", () => setAuditTick((t) => t + 1), 1000);
      if (payload.action && !String(payload.action).startsWith("call:")) {
        pushFeed({
          id: payload.id,
          kind: "audit",
          ts: payload.ts,
          severity: payload.status === "error" ? "warning" : "info",
          label: payload.action,
          message:
            (payload.entityId ? `${payload.entityId}: ` : "") +
            (typeof payload.detail === "object" && payload.detail
              ? payload.detail.note ?? payload.detail.message ?? payload.action
              : payload.action),
        });
      }
      throttle("summary", refetchSummary, 1000);
    } else if (type === "referral") {
      throttle("ref", refetchReferrals, 300);
    } else if (type === "outbox") {
      throttle("outbox", refetchOutbox, 300);
      throttle("ref", refetchReferrals, 600);
    }
  });

  const overall = systems.some((s) => s.status === "down")
    ? "down"
    : systems.some((s) => s.status === "degraded")
      ? "degraded"
      : "up";
  const provider = summary.aiProvider ?? "rule-engine";

  const onRecordsChanged = () => {
    refetchPatients();
    refetchOutbox();
    refetchSummary();
    setAuditTick((t) => t + 1);
  };
  const onReferralChanged = () => {
    refetchReferrals();
    refetchOutbox();
    refetchSummary();
  };

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <div className="logo">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 12h4l2 6 4-14 2 8h6" />
            </svg>
          </div>
          <div>
            <h1>SteadyPulse</h1>
            <p>Resilient referral orchestration · Athena · Availity · MuleSoft · Salesforce · PCOIL</p>
          </div>
        </div>
        <div className="summary">
          <div className="stat">
            <div className="v" style={{ color: `var(--${overall})` }}>{overall.toUpperCase()}</div>
            <div className="k">platform</div>
          </div>
          <div className="stat">
            <div className="v">{summary.patients ?? "—"}</div>
            <div className="k">patients</div>
          </div>
          <div className="stat">
            <div className="v">{summary.referrals ?? referrals.length}</div>
            <div className="k">referrals</div>
          </div>
          <div className="stat">
            <div className="v" style={{ color: summary.openAlerts ? "var(--down)" : undefined }}>
              {summary.openAlerts ?? 0}
            </div>
            <div className="k">open alerts</div>
          </div>
          <span className={`badge ${provider !== "rule-engine" ? "ai-on" : "ai-off"}`}>
            {provider === "gemini" ? "AI: Gemini" : provider === "openai" ? "AI: OpenAI" : "AI: clinical engine"}
          </span>
        </div>
      </header>

      <div className="tabs">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            className={`tab-btn ${tab === t.id ? "active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            <span className="ttitle">
              <span className="tnum">{i + 1}</span>
              {t.title}
            </span>
            <span className="tsub">{t.sub}</span>
          </button>
        ))}
      </div>

      {tab === "status" && (
        <>
          <SystemBoard systems={systems} />
          <div className="grid">
            <div>
              <AuthChain systems={systems} />
              <ReadinessPanel operations={operations} />
            </div>
            <ActivityFeed entries={feed} />
          </div>
        </>
      )}

      {tab === "records" && (
        <div className="grid">
          <PatientsLedger patients={patients} onChanged={onRecordsChanged} />
          <div>
            <OutboxPanel items={outbox.items} stats={outbox.stats} />
            <AuditTrail tick={auditTick} />
          </div>
        </div>
      )}

      {tab === "ai" && (
        <div className="grid">
          <ReferralStudio
            patients={patients}
            providers={providers}
            facilities={facilities}
            aiProvider={provider}
            referrals={referrals}
            onChanged={onReferralChanged}
          />
          <ReferralList
            referrals={referrals}
            providers={providers}
            facilities={facilities}
            onChanged={onReferralChanged}
          />
        </div>
      )}
    </div>
  );
}
