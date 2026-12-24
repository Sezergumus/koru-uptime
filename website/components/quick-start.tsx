// Renders the setup commands for each installation method, ready to copy.
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

const METHODS = [
  {
    id: 'source',
    label: 'Source',
    note: 'In a source checkout, with Node.js 24 or newer and pnpm.',
    code: `pnpm install --frozen-lockfile
pnpm build
node dist/cli/index.js init
node dist/cli/index.js serve`,
  },
  {
    id: 'docker',
    label: 'Docker',
    note: 'In a source checkout, with Docker Compose.',
    code: `cp .env.example .env
# Set KORU_SECRET_KEY and KORU_ADMIN_PASSWORD in .env
docker compose up -d --build`,
  },
  {
    id: 'npx',
    label: 'npx',
    note: 'Available after the npm release. Use Source or Docker today.',
    code: `npx koru-uptime init
npx koru-uptime serve`,
  },
] as const;

export function QuickStart() {
  const [active, setActive] = useState(0);
  const [copied, setCopied] = useState(false);
  const method = METHODS[active] ?? METHODS[0];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(method.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Without clipboard access the commands can still be selected by hand.
    }
  };

  return (
    <section id="quickstart" className="page section quickstart">
      <div>
        <h2>Running in a few minutes</h2>
        <p className="lead">
          Setup creates your key, a starter file, and an admin account. Then
          open localhost:3000 and add your first monitor.
        </p>
        <fieldset aria-label="Installation method" className="segment-control">
          {METHODS.map((item, index) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={index === active}
              onClick={() => {
                setActive(index);
                setCopied(false);
              }}
            >
              {item.label}
            </button>
          ))}
        </fieldset>
        <p className="quickstart-note">{method.note}</p>
      </div>
      <figure className="code">
        <figcaption>
          Terminal
          <button type="button" onClick={copy} className="copy">
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </figcaption>
        <pre>{method.code}</pre>
      </figure>
    </section>
  );
}
