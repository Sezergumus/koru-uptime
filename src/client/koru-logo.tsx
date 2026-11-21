// Renders the geometric Koru spiral mark and keeps the document favicon synced with system health.
import { useEffect } from 'react';
import {
  buildKoruFaviconDataUri,
  KORU_BRAND,
  resolveStateHex,
  type VisualState,
} from './brand.ts';

export function KoruLogo(props: {
  readonly state?: VisualState;
  readonly size?: number;
  readonly className?: string;
  readonly monochrome?: boolean;
}) {
  const size = props.size ?? 20;
  const dotColor = props.monochrome
    ? 'currentColor'
    : resolveStateHex(props.state ?? 'UP');

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={props.className}
    >
      <path
        d={KORU_BRAND.spiralPath}
        stroke="currentColor"
        strokeWidth={2.35}
        strokeLinecap="round"
      />
      <circle
        cx={KORU_BRAND.dotCenter.cx}
        cy={KORU_BRAND.dotCenter.cy}
        r={KORU_BRAND.dotCenter.r}
        fill={dotColor}
      />
    </svg>
  );
}

export function useDynamicFavicon(state: VisualState) {
  useEffect(() => {
    const existing =
      document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const link = existing ?? document.createElement('link');
    if (!existing) {
      link.rel = 'icon';
      link.type = 'image/svg+xml';
      document.head.appendChild(link);
    }
    link.href = buildKoruFaviconDataUri(state);
  }, [state]);
}
