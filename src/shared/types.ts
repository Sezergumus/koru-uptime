// Defines adapter-independent monitor configuration and sanitized probe results.
type ProbeOptions = { readonly timeoutMs: number };

export type HttpMonitor = ProbeOptions & {
  readonly type: 'HTTP';
  readonly url: string;
  readonly expectedStatus?: number;
  readonly contains?: string;
};

export type TcpMonitor = ProbeOptions & {
  readonly type: 'TCP';
  readonly host: string;
  readonly port: number;
};

export type DnsMonitor = ProbeOptions & {
  readonly type: 'DNS';
  readonly host: string;
  readonly record: 'A' | 'AAAA';
  readonly expectedAddress?: string;
  readonly server?: string;
};

export type SslMonitor = ProbeOptions & {
  readonly type: 'SSL';
  readonly host: string;
  readonly port: number;
  readonly warnDays: number;
  readonly ca?: string;
};

export type Monitor = HttpMonitor | TcpMonitor | DnsMonitor | SslMonitor;

export type ProbeErrorCode =
  | 'TIMEOUT'
  | 'CONNECTION_REFUSED'
  | 'NETWORK_ERROR'
  | 'DNS_ERROR'
  | 'DNS_MISMATCH'
  | 'TLS_ERROR'
  | 'CERTIFICATE_EXPIRING'
  | 'HTTP_STATUS'
  | 'BODY_MISMATCH'
  | 'BODY_TOO_LARGE'
  | 'INVALID_TARGET';

export type ProbeMetadata = {
  statusCode?: number;
  daysRemaining?: number;
};

type ProbeTiming = { checkedAt: number; latencyMs: number };

export type ProbeOutcome = ProbeMetadata &
  (
    | { status: 'UP' }
    | { status: 'DEGRADED' | 'DOWN'; errorCode: ProbeErrorCode }
    | { status: 'CANCELLED' }
  );

export type ProbeResult = ProbeTiming & ProbeOutcome;

export type ProbeObservation = ProbeMetadata &
  ({ status: 'UP' } | { status: 'DEGRADED'; errorCode: ProbeErrorCode });
