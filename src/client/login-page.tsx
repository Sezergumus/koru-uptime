// Renders the obsidian Linear-style sign-in screen when koru serve requires authentication.
import { Lock } from 'lucide-react';
import { useState } from 'react';
import { KORU_BRAND } from './brand.ts';
import { KoruLogo } from './koru-logo.tsx';
import { useMonitorStore } from './monitor-store.tsx';

export function LoginPage() {
  const { authState, login } = useMonitorStore();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await login(username, password);
      if (!result.ok) {
        setError(result.error ?? 'Authentication failed.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen w-screen items-center justify-center bg-[#08090A] px-4 text-[#EDEDEF]">
      <div className="w-full max-w-[380px] rounded-[10px] border border-white/[0.08] bg-[#0F1012] p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <KoruLogo state="UP" size={22} className="text-[#EDEDEF]" />
            <div>
              <div className="text-[15px] font-semibold tracking-tight text-[#EDEDEF]">
                {KORU_BRAND.name}
              </div>
              <div className="text-[12px] text-[#7A8089]">
                {KORU_BRAND.tagline}
              </div>
            </div>
          </div>
          <Lock className="h-4 w-4 text-[#62666D]" />
        </div>

        {authState.setupRequired ? (
          <div className="rounded-[6px] border border-amber-500/25 bg-amber-500/[0.06] p-3.5 text-[12.5px] leading-relaxed text-[#EDEDEF]">
            <div className="font-medium text-amber-300">
              Admin account not configured
            </div>
            <p className="mt-1 text-[#8A8F98]">
              First admin setup runs locally via the CLI. Run:
            </p>
            <pre className="mt-2 overflow-x-auto rounded bg-[#08090A] px-2.5 py-1.5 font-mono-tabular text-[11.5px] text-[#EDEDEF]">
              koru setup --data-dir ./data
            </pre>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="koru-login-username"
              className="block text-[12.5px] font-medium text-[#8A8F98]"
            >
              Username
            </label>
            <input
              id="koru-login-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#08090A] px-3 text-[13px] text-[#EDEDEF] placeholder:text-[#62666D] focus:border-white/[0.25] focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="koru-login-password"
              className="block text-[12.5px] font-medium text-[#8A8F98]"
            >
              Password
            </label>
            <input
              id="koru-login-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="h-9 w-full rounded-[6px] border border-white/[0.08] bg-[#08090A] px-3 text-[13px] text-[#EDEDEF] placeholder:text-[#62666D] focus:border-white/[0.25] focus:outline-none"
            />
          </div>

          {error ? (
            <div
              role="alert"
              className="rounded-[5px] border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 py-2 text-[12.5px] text-[#EF4444]"
            >
              {error}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={submitting || authState.setupRequired}
            className="btn-tactile h-9 w-full rounded-[6px] bg-[#EDEDEF] text-[13px] font-medium text-[#08090A] hover:bg-white disabled:cursor-not-allowed disabled:opacity-45"
          >
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        <div className="flex items-center justify-between border-t border-white/[0.06] pt-3 text-[12px] text-[#7A8089]">
          <span>Public status page</span>
          <a
            href="/status"
            className="text-[#EDEDEF] underline-offset-2 hover:underline"
          >
            View /status
          </a>
        </div>
      </div>
    </div>
  );
}
