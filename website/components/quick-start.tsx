// Renders the interactive Quick Start section with mode tabs and copyable setup commands.
import { Check, Copy } from "lucide-react";
import { useState } from "react";

type StartMode = "npx" | "docker" | "source";

const COMMANDS: Record<
  StartMode,
  { subtitle: string; code: string; output: string }
> = {
  npx: {
    subtitle:
      "After npm release. Use Source or Docker today. Requires Node.js 24+.",
    code: `npx koru-uptime init\nnpx koru-uptime serve`,
    output: `# Example after release\n# Configuration initialized\n# Open localhost:3000`,
  },
  docker: {
    subtitle:
      "Requires a source checkout and Docker Compose. Set the secrets in .env, then start Koru.",
    code: `cp .env.example .env\n# Set KORU_SECRET_KEY and KORU_ADMIN_PASSWORD in .env\ndocker compose up -d --build`,
    output: `# Example output\n[+] Running\n# Open localhost:3000`,
  },
  source: {
    subtitle:
      "Requires a source checkout, Node.js 24+, and pnpm. Build, initialize, and start Koru.",
    code: `pnpm install --frozen-lockfile\npnpm build\nnode dist/cli/index.js init\nnode dist/cli/index.js serve`,
    output: `# Example output\n# Configuration initialized\n# Open localhost:3000`,
  },
};

export function QuickStart() {
  const [mode, setMode] = useState<StartMode>("source");
  const [copied, setCopied] = useState(false);

  const current = COMMANDS[mode];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(current.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <section id="quickstart" className="mx-auto max-w-6xl px-6 py-24">
      <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0F1012] p-5 sm:p-10">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
          <div>
            <p className="font-mono-tabular text-[11px] uppercase tracking-[0.14em] text-[#10B981]">
              Quick Start
            </p>
            <h2 className="mt-2 text-2xl font-semibold tracking-[-0.03em] text-[#EDEDEF] sm:text-3xl">
              Run Koru locally.
            </h2>
            <p className="mt-2 min-h-[72px] max-w-xl text-[14px] sm:min-h-[48px] leading-relaxed text-[#8A8F98]">
              {current.subtitle}
            </p>
          </div>

          <fieldset
            aria-label="Installation method"
            className="inline-flex min-w-0 shrink-0 rounded-xl border border-white/[0.08] bg-[#08090A] p-1"
          >
            {(
              [
                ["source", "Source"],
                ["docker", "Docker"],
                ["npx", "npx"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                onClick={() => {
                  setMode(id);
                  setCopied(false);
                }}
                className={`pressable cursor-pointer rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium ${
                  mode === id
                    ? "bg-[#1A1C20] text-[#EDEDEF]"
                    : "text-[#8A8F98] hover:text-[#EDEDEF]"
                }`}
              >
                {label}
              </button>
            ))}
          </fieldset>
        </div>

        <div className="relative mt-6 overflow-hidden rounded-md border border-white/[0.08] bg-[#08090A]">
          <div className="border-b border-white/[0.06] px-5 py-5 font-mono-tabular text-[11px] text-[#8A8F98]">
            terminal
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="pressable absolute top-3.5 right-3.5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#141518] px-3 py-1.5 text-[12px] text-[#EDEDEF]"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#10B981]" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-[#8A8F98]" />
                Copy
              </>
            )}
          </button>
          <pre className="font-mono-tabular min-h-[124px] overflow-x-auto p-5 text-[13px] leading-relaxed text-[#EDEDEF]">
            {current.code
              .split("\n")
              .map((line) => (line.startsWith("#") ? line : `$ ${line}`))
              .join("\n")}
          </pre>
          <pre className="font-mono-tabular min-h-[100px] overflow-x-auto border-t border-white/[0.06] p-5 text-[12px] leading-relaxed text-[#8A8F98]">
            {current.output}
          </pre>
        </div>
      </div>
    </section>
  );
}
