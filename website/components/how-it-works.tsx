// Explains the default check-to-notification lifecycle.
const STEPS = [
  ['Probe', 'One scheduler, bounded concurrency.'],
  ['3 consecutive failures', 'Default threshold; cancellations excluded.'],
  ['Incident opened', 'DOWN confirmed; first failure recorded.'],
  ['Outbox row', 'Same SQLite transaction as the incident.'],
  ['Slack / Webhook delivery', 'Retry delivery with a stable idempotency key.'],
] as const;

export function HowItWorks() {
  return (
    <section id="how-it-works" className="site-section">
      <p className="eyebrow">How it works</p>
      <h2 className="section-title">The lifecycle of a check.</h2>
      <ol className="check-flow">
        {STEPS.map(([title, detail], index) => (
          <li key={title}>
            <span className="flow-number font-mono-tabular">0{index + 1}</span>
            <h3>{title}</h3>
            <p>{detail}</p>
          </li>
        ))}
      </ol>
      <p className="mt-5 text-[13px] text-[#8A8F98]">
        Events publish after commit. Two consecutive successful checks confirm
        recovery by default. Notification delivery is at least once.
      </p>
    </section>
  );
}
