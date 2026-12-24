// Renders the setup commands for each installation method, ready to copy.
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';

const METHODS = [
  {
    id: 'npx',
    label: 'npx',
    note: 'In an empty folder, with Node.js 24 or newer.',
    code: `npx koru-uptime init
npx koru-uptime serve`,
  },
  {
    id: 'docker',
    label: 'Docker',
    note: 'For Intel, AMD, and ARM. Choose a password, then sign in as admin.',
    code: `docker run -d --name koru --restart unless-stopped \\
  -p 3000:3000 -v koru_data:/data \\
  -e KORU_SECRET_KEY="$(openssl rand -base64 32)" \\
  -e KORU_ADMIN_PASSWORD="choose-a-password" \\
  ghcr.io/sezergumus/koru-uptime:0.1.1`,
  },
  {
    id: 'source',
    label: 'Source',
    note: 'With Node.js 24 or newer and pnpm.',
    code: `git clone https://github.com/Sezergumus/koru-uptime.git
cd koru-uptime
pnpm install --frozen-lockfile
pnpm build
node dist/cli/index.js init
node dist/cli/index.js serve`,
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
        <h2>Running in a minute</h2>
        <p className="lead">
          Run the commands, open localhost:3000, and add your first monitor.
          Everything stays on your machine.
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
