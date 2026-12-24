// Composes the landing page around the real product and measured engine behavior.
import { Activity, Cpu, Database, Lock, Radio, Terminal } from 'lucide-react';
import { Benchmarks } from './components/benchmarks.tsx';
import { Coverage } from './components/coverage.tsx';
import { HeroGlobe } from './components/hero-globe.tsx';
import { KoruDemo } from './components/koru-demo.tsx';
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

export function App() {
  return (
    <>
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
          <ul className="pillars">
            {PILLARS.map(([Icon, label]) => (
              <li key={label}>
                <Icon size={16} />
                {label}
              </li>
            ))}
          </ul>
        </HeroGlobe>
        <KoruDemo />
        <ProductShowcase />
        <Coverage />
        <Benchmarks />
        <QuickStart />
      </main>
      <footer className="site-footer">
        <div className="page">
          <p className="brand">
            <KoruMark size={20} />
            Koru
          </p>
          <nav aria-label="Footer">
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
            <a
              href={`${GITHUB_URL}/blob/main/koru_architecture_and_project_documentation.md`}
              target="_blank"
              rel="noreferrer"
            >
              Architecture
            </a>
            <a
              href={`${GITHUB_URL}/blob/main/LICENSE`}
              target="_blank"
              rel="noreferrer"
            >
              MIT license
            </a>
          </nav>
        </div>
      </footer>
    </>
  );
}
