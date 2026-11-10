// Provides one-click clipboard copy controls for keys, URLs, YAML configs, and CLI commands.
import { Check, Copy } from 'lucide-react';
import { useCallback, useState } from 'react';

export function CopyButton(props: {
  readonly value: string;
  readonly label?: string;
  readonly className?: string;
  readonly title?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      try {
        await navigator.clipboard.writeText(props.value);
      } catch {
        const textarea = document.createElement('textarea');
        textarea.value = props.value;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    },
    [props.value],
  );

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={props.title ?? 'Copy to clipboard'}
      className={`inline-flex items-center gap-1.5 rounded-[4px] border border-white/[0.06] bg-white/[0.02] px-2 py-1 text-[11px] font-medium text-[#8A8F98] transition-colors duration-150 hover:border-white/[0.12] hover:bg-[#141518] hover:text-[#EDEDEF] focus:outline-none focus:ring-1 focus:ring-white/25 ${props.className ?? ''}`}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-[#10B981]" />
      ) : (
        <Copy className="h-3.5 w-3.5" />
      )}
      {props.label ? <span>{copied ? 'Copied' : props.label}</span> : null}
    </button>
  );
}
