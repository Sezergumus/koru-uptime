// Renders the sign-in screen, with the Koru mark still asleep, when koru serve requires authentication.
import { useState } from 'react';
import { KORU_BRAND } from './brand.ts';
import { KoruSpiral } from './koru-spiral.tsx';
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
    <div className="koru-login monitor-pane bg-[#0A0B0D] text-[#EDEDEF]">
      <div className="overview-hero" data-state="idle">
        <KoruSpiral rows={[]} state="idle" today={0} opensStill />
        <div className="koru-login-form space-y-6">
          <div>
            <h1 className="text-[40px] leading-tight font-medium tracking-[-0.04em]">
              {KORU_BRAND.name}
            </h1>
            <p className="mt-1 text-[14px] text-[#A4A9B1]">
              {KORU_BRAND.tagline}
            </p>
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
    </div>
  );
}
