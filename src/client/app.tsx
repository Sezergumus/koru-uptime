// Renders the root application shell for the Koru web interface.
export function App() {
  return (
    <div className="min-h-screen bg-[#08090A] text-[#EDEDEF]">
      <header className="flex h-11 items-center justify-between border-b border-white/[0.06] bg-[#0F1012] px-4">
        <div className="flex items-center gap-2.5">
          <span className="h-2 w-2 rounded-full bg-[#10B981]" />
          <span className="font-medium tracking-tight text-[#EDEDEF]">
            koru
          </span>
          <span className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono-tabular text-[11px] text-[#8A8F98]">
            v0.1.0
          </span>
        </div>
        <div className="font-mono-tabular text-[12px] text-[#8A8F98]">
          Self-hosted monitoring engine
        </div>
      </header>
    </div>
  );
}
