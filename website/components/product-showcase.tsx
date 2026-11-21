// Displays real standalone-client captures with the mock dataset.
import { useEffect, useRef, useState } from 'react';

const VIEWS = [
  {
    id: 'monitors',
    label: 'Monitors',
    alt: 'Koru monitors list with health states, latency, and uptime history.',
    description: 'Scan health, latency, and uptime across your services.',
  },
  {
    id: 'inspector',
    label: 'Inspector',
    alt: 'Koru monitor inspector open beside the monitors list.',
    description: 'Inspect a monitor without losing your place in the list.',
  },
  {
    id: 'public-status',
    label: 'Public status',
    alt: 'Koru public status view with published monitor availability.',
    description: 'Share service availability through the public status view.',
  },
] as const;
export function ProductShowcase() {
  const [active, setActive] = useState(0);
  const [enlarged, setEnlarged] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const view = VIEWS[active] ?? VIEWS[0];

  useEffect(() => {
    if (!enlarged) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.showModal();
    const scrollRegion =
      dialog.querySelector<HTMLElement>('.screenshot-scroll');
    if (scrollRegion) {
      // Start at the actual inspector rather than the sidebar on narrow screens.
      scrollRegion.scrollLeft = active === 1 ? scrollRegion.scrollWidth : 0;
      scrollRegion.scrollTop = 0;
    }
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [enlarged, active]);

  return (
    <section id="product" className="site-section">
      <p className="eyebrow">Product</p>
      <h2 className="section-title">Your services, at a glance.</h2>
      <p className="mt-3 text-[15px] text-[#8A8F98]">
        Monitors, diagnostics, and public status in one workspace.
      </p>
      <div
        role="tablist"
        aria-label="Product screenshots"
        className="segment-control mt-8"
      >
        {VIEWS.map((item, index) => (
          <button
            key={item.id}
            id={`product-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={active === index}
            aria-controls="product-panel"
            tabIndex={active === index ? 0 : -1}
            onClick={() => setActive(index)}
            onKeyDown={(event) => {
              const next =
                event.key === 'ArrowRight'
                  ? (index + 1) % VIEWS.length
                  : event.key === 'ArrowLeft'
                    ? (index + VIEWS.length - 1) % VIEWS.length
                    : event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? VIEWS.length - 1
                        : null;
              if (next === null) return;
              event.preventDefault();
              setActive(next);
              document
                .getElementById(`product-tab-${(VIEWS[next] ?? VIEWS[0]).id}`)
                ?.focus();
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        id="product-panel"
        role="tabpanel"
        aria-labelledby={`product-tab-${view.id}`}
        className="mt-4"
      >
        <button
          type="button"
          aria-label={`Enlarge ${view.label} screenshot`}
          aria-haspopup="dialog"
          onClick={() => setEnlarged(true)}
          className="block w-full cursor-zoom-in overflow-hidden rounded-md border border-white/[0.12] bg-[#0F1012]"
        >
          <img
            src={`./product-${view.id}.webp`}
            alt={view.alt}
            width={1440}
            height={900}
            loading="lazy"
            className="block h-auto w-full"
          />
        </button>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#8A8F98]">
          <p>{view.description}</p>
          <p className="flex items-center gap-3">
            <span className="rounded border border-white/[0.12] px-2 py-0.5 text-[10px]">
              Example data
            </span>
            <span>Click to enlarge</span>
          </p>
        </div>
      </div>
      <dialog
        ref={dialogRef}
        aria-labelledby="screenshot-title"
        aria-describedby="screenshot-help"
        onClose={() => setEnlarged(false)}
        className="screenshot-dialog"
      >
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.12] px-4 py-3">
          <div>
            <h3 id="screenshot-title" className="text-sm font-medium">
              {view.label}
            </h3>
            <p id="screenshot-help" className="mt-1 text-[11px] text-[#8A8F98]">
              Example data · Scroll to inspect
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEnlarged(false)}
            className="shrink-0 rounded border border-white/[0.16] px-3 py-2 text-[12px]"
          >
            Close
          </button>
        </div>
        <section
          className="screenshot-scroll"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: The overflow region needs focus for keyboard panning.
          tabIndex={0}
          aria-label="Enlarged screenshot"
        >
          <img
            src={`./product-${view.id}.webp`}
            alt={view.alt}
            width={1440}
            height={900}
            className="block max-w-none"
          />
        </section>
      </dialog>
    </section>
  );
}
