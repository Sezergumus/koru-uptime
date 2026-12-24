// Shows what Koru can watch, each kind with a working koru.yml example.
import { useState } from 'react';

const KINDS = [
  {
    id: 'http',
    title: 'Websites and APIs',
    text: 'Status code, response text, and latency.',
    yaml: `- key: api-health
  name: API health
  type: HTTP
  url: https://example.com/health
  expected_status: 200
  contains: ok`,
    command: 'koru check https://example.com/health',
  },
  {
    id: 'ssl',
    title: 'Certificates',
    text: 'A warning two weeks before one expires.',
    yaml: `- key: api-certificate
  name: API certificate
  type: SSL
  host: example.com
  port: 443
  warn_days: 14`,
    command: 'koru check ssl://example.com:443',
  },
  {
    id: 'heartbeat',
    title: 'Cron jobs and backups',
    text: 'Your job calls Koru. Silence is the alarm.',
    yaml: `- key: nightly-backup
  name: Nightly backup
  type: HEARTBEAT
  expected_every_seconds: 86400
  grace_seconds: 1800`,
    command: 'curl -X POST https://koru.example.com/api/heartbeat/<token>',
  },
  {
    id: 'tcp',
    title: 'Databases and ports',
    text: 'Anything that accepts a TCP connection.',
    yaml: `- key: postgres
  name: Postgres
  type: TCP
  host: 127.0.0.1
  port: 5432`,
    command: 'koru check tcp://127.0.0.1:5432',
  },
  {
    id: 'dns',
    title: 'DNS records',
    text: 'A and AAAA answers, from the resolver you choose.',
    yaml: `- key: public-dns
  name: Public DNS
  type: DNS
  host: example.com
  record: A`,
    command: 'koru check dns://example.com --record A',
  },
] as const;

export function Coverage() {
  const [active, setActive] = useState(0);
  const kind = KINDS[active] ?? KINDS[0];
  return (
    <section id="coverage" className="page section coverage">
      <div>
        <h2>Everything that should answer</h2>
        <p className="lead">
          Add monitors in the dashboard, or keep them in a file next to your
          code. Both work at the same time.
        </p>
        <ul className="kinds">
          {KINDS.map((item, index) => (
            <li key={item.id}>
              <button
                type="button"
                aria-pressed={index === active}
                onClick={() => setActive(index)}
              >
                <b>{item.title}</b>
                <span>{item.text}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <figure className="code">
        <figcaption>koru.yml</figcaption>
        <pre>{kind.yaml}</pre>
        <figcaption>
          {kind.id === 'heartbeat'
            ? 'At the end of your job'
            : 'Or try it once, without a database'}
        </figcaption>
        <pre>{kind.command}</pre>
      </figure>
    </section>
  );
}
