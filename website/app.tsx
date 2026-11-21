// Composes the landing page around the real product and measured engine behavior.
import { Activity, Cpu, Database, Lock, Radio, Terminal } from 'lucide-react';
import { Benchmarks } from './components/benchmarks.tsx';
import { HeroGlobe } from './components/hero-globe.tsx';
import { HowItWorks } from './components/how-it-works.tsx';
import { KoruMark } from './components/koru-mark.tsx';
import { ProductShowcase } from './components/product-showcase.tsx';
import { QuickStart } from './components/quick-start.tsx';

const GITHUB_URL = 'https://github.com/Sezergumus/koru-uptime';
const NAVIGATION = [
  ['overview', 'Overview'],
  ['how-it-works', 'How it works'],
  ['product', 'Product'],
  ['benchmarks', 'Benchmarks'],
  ['quickstart', 'Quick start'],
] as const;
const PILLARS = [
  [Cpu, 'Node.js 24+'],
  [Database, 'SQLite WAL'],
  [Activity, 'Min-Heap Scheduler'],
  [Lock, 'AES-256-GCM'],
  [Radio, 'SSE Live Stream'],
  [Terminal, 'Headless CLI'],
] as const;
const ARCHITECTURE = [
  [
    'Single process + SQLite WAL',
    'One Node.js process, one scheduler, embedded SQLite. Bounded concurrency keeps checks predictable; server and UI dependencies load only when needed.',
  ],
  [
    'Honest uptime & exact p95',
    'Time-weighted uptime excludes coverage gaps. Hourly p95 is exact; longer ranges use merged histograms and are approximate. Percentiles are never averaged.',
  ],
  [
    'Secure by default',
    'Authenticated management, scrypt passwords, and AES-256-GCM secrets. Public status exposes availability without private connection details.',
  ],
] as const;

export function App() {
  return (
    <div className="min-h-screen bg-[#08090A] text-[#EDEDEF]">
      <header className="nav-translucent sticky top-0 z-50 border-b border-white/[0.06]">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-5 px-6">
          <a
            href="#overview"
            className="flex items-center gap-2.5 text-[#EDEDEF] no-underline"
          >
            <KoruMark size={24} />
            <span className="text-[16px] font-semibold tracking-[-0.02em]">
              Koru
            </span>
          </a>
          <nav
            aria-label="Primary"
            className="hidden items-center gap-5 text-[13px] text-[#8A8F98] lg:flex"
          >
            {NAVIGATION.map(([id, label]) => (
              <a key={id} href={`#${id}`} className="hover:text-[#EDEDEF]">
                {label}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="pressable hidden rounded-lg border border-white/[0.08] px-3 py-1.5 text-[12.5px] font-medium text-[#8A8F98] hover:border-white/20 hover:text-[#EDEDEF] sm:inline-flex"
            >
              GitHub
            </a>
            <a
              href="#quickstart"
              className="cta-layered inline-flex items-center rounded-xl px-4 py-1.5 text-[13px] font-medium text-[#EDEDEF]"
            >
              Get Started
            </a>
          </div>
        </div>
        <nav
          aria-label="Mobile primary"
          className="flex gap-5 overflow-x-auto border-t border-white/[0.06] px-6 py-3 text-[12px] whitespace-nowrap text-[#8A8F98] lg:hidden"
        >
          {NAVIGATION.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="hover:text-[#EDEDEF]">
              {label}
            </a>
          ))}
        </nav>
      </header>
      <main>
        <HeroGlobe>
          <div className="relative z-10 mt-14 border-t border-white/[0.06] pt-8">
            <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-6">
              {PILLARS.map(([Icon, label]) => (
                <div
                  key={label}
                  className="flex items-center justify-center gap-2.5 text-[#8A8F98]"
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="text-[13px] font-medium">{label}</span>
                </div>
              ))}
            </div>
          </div>
        </HeroGlobe>
        <HowItWorks />
        <ProductShowcase />
        <section
          id="architecture"
          className="site-section border-t border-white/[0.06]"
        >
          <p className="eyebrow">Engineering discipline</p>
          <h2 className="section-title">Small by design.</h2>
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {ARCHITECTURE.map(([title, description]) => (
              <article
                key={title}
                className="rounded-md border border-white/[0.08] bg-[#0F1012] p-6"
              >
                <h3 className="text-[16px] font-semibold">{title}</h3>
                <p className="mt-3 text-[13.5px] leading-relaxed text-[#8A8F98]">
                  {description}
                </p>
              </article>
            ))}
          </div>
        </section>
        <Benchmarks />
        <QuickStart />
        <section
          aria-label="Get started with Koru"
          className="site-section flex flex-col items-start justify-between gap-6 border-t border-white/[0.06] sm:flex-row sm:items-center"
        >
          <p className="text-2xl font-medium tracking-[-0.03em]">
            Monitor your services on your own infrastructure.
          </p>
          <div className="flex shrink-0 gap-3">
            <a
              href="#quickstart"
              className="rounded-md bg-[#EDEDEF] px-4 py-2 text-[13px] font-medium text-[#08090A]"
            >
              Get started
            </a>
            <a
              href="#product"
              className="rounded-md border border-white/[0.12] px-4 py-2 text-[13px]"
            >
              Explore the product
            </a>
          </div>
        </section>
      </main>
      <footer className="border-t border-white/[0.06] py-12">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-6 px-6 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <KoruMark size={20} />
            <div>
              <div className="text-[14px] font-semibold">Koru</div>
              <div className="text-[12px] text-[#7A8089]">
                Quiet until something breaks. · BUSL-1.1
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-6 text-[13px] text-[#8A8F98]">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#EDEDEF]"
            >
              GitHub
            </a>
            <a
              href={`${GITHUB_URL}/blob/main/koru_architecture_and_project_documentation.md`}
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#EDEDEF]"
            >
              Architecture
            </a>
            <a href="#benchmarks" className="hover:text-[#EDEDEF]">
              Performance
            </a>
            <a
              href={`${GITHUB_URL}/blob/main/LICENSE`}
              target="_blank"
              rel="noreferrer"
              className="hover:text-[#EDEDEF]"
            >
              License
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
