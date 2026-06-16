import type { HealthSystem } from "../api.ts";

interface ChainNode {
  key: string;
  label: string;
}

const SPECIALIST_CHAIN: ChainNode[] = [
  { key: "salesforce", label: "Salesforce" },
  { key: "mulesoft", label: "MuleSoft" },
  { key: "frontend", label: "SteadyPulse" },
];

const PATIENT_CHAIN: ChainNode[] = [
  { key: "athena", label: "Athena" },
  { key: "pcoil", label: "PCOIL" },
  { key: "frontend", label: "SteadyPulse" },
];

const AUTH_CHAIN: ChainNode[] = [
  { key: "frontend", label: "SteadyPulse" },
  { key: "mulesoft", label: "MuleSoft" },
  { key: "availity", label: "Availity" },
  { key: "athena", label: "Athena" },
];

function ChainRow({
  title,
  chain,
  systems,
}: {
  title: string;
  chain: ChainNode[];
  systems: HealthSystem[];
}) {
  const statusOf = (key: string) => {
    if (key === "frontend") return "up";
    return systems.find((s) => s.system === key)?.status ?? "up";
  };

  return (
    <div className="chain-section">
      <div className="chain-title">{title}</div>
      <div className="chain">
        {chain.map((node, i) => (
          <div key={node.key + i} style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <div className={`chain-node ${statusOf(node.key)}`}>
              <div className="cn">{node.label}</div>
              <div className="cs">{statusOf(node.key).toUpperCase()}</div>
            </div>
            {i < chain.length - 1 && <span className="chain-arrow">&rarr;</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function AuthChain({ systems }: { systems: HealthSystem[] }) {
  return (
    <div className="panel">
      <h2>Authorization &amp; Data Chain</h2>
      <div className="sub">
        Data flows across all 5 downstream systems. Each chain shows real-time
        health — a single DOWN node blocks the entire path.
      </div>
      <ChainRow
        title="Specialist Details"
        chain={SPECIALIST_CHAIN}
        systems={systems}
      />
      <ChainRow
        title="Patient Details"
        chain={PATIENT_CHAIN}
        systems={systems}
      />
      <ChainRow
        title="Authorization Submission"
        chain={AUTH_CHAIN}
        systems={systems}
      />
    </div>
  );
}
