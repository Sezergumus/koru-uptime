// Explains the default check-to-notification lifecycle and lights up as the koru demo reaches each step.
const STEPS = [
  ['Probe', 'One scheduler, bounded concurrency.'],
  ['3 consecutive failures', 'Default threshold; cancellations excluded.'],
  ['Incident opened', 'DOWN confirmed; first failure recorded.'],
  ['Outbox row', 'Same SQLite transaction as the incident.'],
  ['Slack / Webhook delivery', 'Retry delivery with a stable idempotency key.'],
] as const;

export function CheckFlow(props: {
  readonly reached: number;
  readonly isRecovered: boolean;
}) {
  return (
    <div className="page check-flow-band">
      <h3>The lifecycle of a check</h3>
      <ol className="check-flow">
        {STEPS.map(([title, detail], index) => (
          <li key={title} data-reached={index < props.reached || undefined}>
            <span className="flow-number">0{index + 1}</span>
            <h4>{title}</h4>
            <p>{detail}</p>
          </li>
        ))}
      </ol>
      <p
        className="flow-recovery"
        data-reached={props.isRecovered || undefined}
      >
        Two consecutive successful checks confirm recovery by default, and you
        hear about that too.
      </p>
    </div>
  );
}
