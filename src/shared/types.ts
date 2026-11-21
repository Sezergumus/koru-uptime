// Defines adapter-independent monitor configuration and sanitized probe results.
type ProbeOptions = { readonly timeoutMs: number };

export type HttpMonitor = ProbeOptions & {
  readonly type: 'HTTP';
  readonly url: string;
  readonly expectedStatus?: number;
  readonly contains?: string;
  readonly headerRefs?: Readonly<Record<string, string>>;
};

export type ResolvedHttpMonitor = HttpMonitor & {
  readonly headers?: Readonly<Record<string, string>>;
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

export type HeartbeatMonitor = {
  readonly type: 'HEARTBEAT';
  readonly expectedEverySeconds: number;
  readonly graceSeconds: number;
};

export type Monitor = HttpMonitor | TcpMonitor | DnsMonitor | SslMonitor;
export type MonitorConfig = Monitor | HeartbeatMonitor;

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

export type HeartbeatErrorCode = 'HEARTBEAT_MISSED' | 'HEARTBEAT_FAILED_SIGNAL';

export type AnyErrorCode = ProbeErrorCode | HeartbeatErrorCode;

export type ProbeMetadata = {
  statusCode?: number;
  daysRemaining?: number;
};

type ProbeTiming = { checkedAt: number; latencyMs: number };

export type ProbeOutcome = ProbeMetadata &
  (
    | { status: 'UP' }
    | { status: 'DEGRADED' | 'DOWN'; errorCode: AnyErrorCode }
    | { status: 'CANCELLED' }
  );

export type ProbeResult = ProbeTiming & ProbeOutcome;

export type ProbeObservation = ProbeMetadata &
  ({ status: 'UP' } | { status: 'DEGRADED'; errorCode: AnyErrorCode });
