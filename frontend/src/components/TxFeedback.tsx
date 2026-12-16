import { EXPLORER_BASE } from "../config";
import type { InvokePhase } from "../stellar/invoke";

export type TxState =
  | { kind: "idle" }
  | { kind: "pending"; phase: InvokePhase; label: string }
  | { kind: "success"; hash: string; label: string }
  | { kind: "error"; message: string };

const PHASE_LABELS: Record<InvokePhase, string> = {
  simulating: "Simulating against the contract…",
  signing: "Waiting for your Freighter signature…",
  sending: "Sending to Stellar testnet…",
  confirming: "Waiting for confirmation…",
  done: "Confirmed",
};

const PHASE_ORDER: InvokePhase[] = [
  "simulating",
  "signing",
  "sending",
  "confirming",
];

const PHASE_SHORT: Record<string, string> = {
  simulating: "Simulate",
  signing: "Sign",
  sending: "Send",
  confirming: "Confirm",
};

function PhaseStepper({ phase }: { phase: InvokePhase }) {
  const activeIndex =
    phase === "done" ? PHASE_ORDER.length : PHASE_ORDER.indexOf(phase);
  return (
    <div className="tx-steps" aria-hidden="true">
      {PHASE_ORDER.map((step, index) => {
        const done = index < activeIndex;
        const active = index === activeIndex;
        return (
          <span className="tx-step" key={step}>
            <span
              className={`tx-step-dot${done ? " done" : active ? " active" : ""}`}
            >
              {done ? "✓" : index + 1}
            </span>
            <span className={`tx-step-label${active ? " active" : ""}`}>
              {PHASE_SHORT[step]}
            </span>
            {index < PHASE_ORDER.length - 1 && (
              <span className={`tx-step-line${done ? " done" : ""}`} />
            )}
          </span>
        );
      })}
    </div>
  );
}

export function TxFeedback({ state }: { state: TxState }) {
  if (state.kind === "idle") return null;
  if (state.kind === "pending") {
    return (
      <div className="tx-feedback tx-pending" role="status">
        <span>
          {state.label}: {PHASE_LABELS[state.phase]}
        </span>
        <PhaseStepper phase={state.phase} />
      </div>
    );
  }
  if (state.kind === "success") {
    return (
      <div className="tx-feedback tx-success" role="status">
        <span>
          {state.label} confirmed.{" "}
          <a
            href={`${EXPLORER_BASE}/tx/${state.hash}`}
            target="_blank"
            rel="noreferrer"
          >
            View transaction
          </a>
        </span>
        <PhaseStepper phase="done" />
      </div>
    );
  }
  return (
    <p className="tx-feedback tx-error" role="alert">
      {state.message}
    </p>
  );
}
