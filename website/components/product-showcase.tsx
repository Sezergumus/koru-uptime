// Displays real standalone-client captures with the mock dataset.
import { useEffect, useRef, useState } from 'react';

const VIEWS = [
  {
    id: 'monitors',
    label: 'Monitors',
    alt: 'Koru monitors list with health states, latency, and uptime history.',
    description: 'Every monitor in one list. Sort, filter, or press J and K.',
  },
  {
    id: 'inspector',
    label: 'Inspector',
    alt: 'Koru monitor inspector open beside the monitors list.',
    description: 'Open a monitor without losing your place in the list.',
  },
  {
    id: 'overview',
    label: 'Overview',
    alt: 'Koru overview with the koru mark, open issues, and project health.',
    description: 'What is wrong now, and what the last 90 days looked like.',
  },
  {
    id: 'public-status',
    label: 'Status page',
    alt: 'Koru public status page with published monitor availability.',
    description: 'A public page that never shows addresses or error details.',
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
      scrollRegion.scrollLeft =
        view.id === 'inspector' ? scrollRegion.scrollWidth : 0;
      scrollRegion.scrollTop = 0;
    }
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [enlarged, view.id]);

  return (
    <section id="product" className="page section">
      <h2>One place to look</h2>
      <p className="lead">
        The dashboard says what is wrong in one sentence. Everything else is a
        keystroke away.
      </p>
      <div
        role="tablist"
        aria-label="Product screenshots"
        className="segment-control"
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
        className="showcase-panel"
      >
        <button
          type="button"
          aria-label={`Enlarge ${view.label} screenshot`}
          aria-haspopup="dialog"
          onClick={() => setEnlarged(true)}
          className="showcase-shot"
        >
          <picture>
            <source
              media="(max-width: 599px)"
              srcSet={`./product-${view.id}-phone.webp`}
              width={390}
              height={700}
            />
            <img
              src={`./product-${view.id}.webp`}
              alt={view.alt}
              width={1440}
              height={900}
              loading="lazy"
              className="block h-auto w-full"
            />
          </picture>
        </button>
        <div className="showcase-caption">
          <p>{view.description}</p>
          <p>
            Example data.{' '}
            <span className="wide-only">Select the picture to enlarge it.</span>
            <span className="phone-only">Select it for the desktop view.</span>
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
            <p id="screenshot-help" className="mt-1 text-[13px] text-[#8A8F98]">
              Example data. Scroll to look around.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEnlarged(false)}
            className="button"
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
