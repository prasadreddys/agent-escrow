/** The vault dial: AgentEscrow's mark. Outer ring turns slowly; spokes
 *  and hub stay fixed, like a combination dial at rest. */
export function VaultMark({ className = "vault-mark" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <g className="dial">
        <circle cx="24" cy="24" r="20" stroke="#ffb224" strokeWidth="2.5" />
        <path
          d="M24 4v7M24 37v7M4 24h7M37 24h7M9.9 9.9l5 5M33.1 33.1l5 5M38.1 9.9l-5 5M14.9 33.1l-5 5"
          stroke="#ffb224"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </g>
      <circle cx="24" cy="24" r="11.5" stroke="rgba(244,241,234,0.55)" strokeWidth="1.5" />
      <circle cx="24" cy="24" r="4.5" fill="#ffb224" />
    </svg>
  );
}
