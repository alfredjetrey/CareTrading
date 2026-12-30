/** API contract types (mirrors docs/openapi.yaml). Framework-agnostic. */
export type Role = 'admin' | 'trader' | 'auditor';

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  status: 'active' | 'disabled';
  /** 'oidc' accounts sign in through the company identity provider. */
  identityProvider?: 'local' | 'oidc';
  lastLoginAt: string | null;
  createdAt: string;
}

export interface Session {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: User;
}

/** Care Trading Inc.'s business areas (codes match trading.sectors). */
export type SectorCode = 'RICE' | 'AGRI' | 'PAPER' | 'CONSUMER' | 'LOGISTICS' | 'AFRICA_SC';

export interface Sector {
  code: SectorCode;
  name: string;
  description: string;
}

/** A tradable product: goods (tonnes, cases) or capacity (pallet-weeks, slots). */
export interface Instrument {
  symbol: string;
  name: string;
  sector: SectorCode;
  /** Unit of trade, e.g. "tonne", "case", "pallet-week". Prices are per unit. */
  unit: string;
  description: string;
  basePrice: string;
  /** Licence needed to trade (e.g. SFC_LICENCE for food imported into Canada), or null. */
  requiredLicence: string | null;
  /** Estimated kg CO2e avoided per unit (recovered paper vs. virgin fibre), else 0. */
  co2eAvoidedKg: number;
  /** Trade lane: where the goods come from and where they are delivered (null = local service). */
  origin: string | null;
  destination: string | null;
}

export interface Quote {
  symbol: string;
  price: number;
  change: number;
  changePct: number;
  ts: string;
}

export interface Position {
  symbol: string;
  name: string;
  sector: SectorCode | 'OTHER';
  unit: string;
  quantity: number;
  avgCost: number;
  price: number;
  marketValue: number;
  unrealizedPnl: number;
}

export interface Portfolio {
  currency: string;
  cash: number;
  marketValue: number;
  totalValue: number;
  positions: Position[];
  sectors: { sector: SectorCode | 'OTHER'; marketValue: number }[];
  sustainability: { co2eAvoidedKg: number };
}

export interface LicenceGrant {
  userId: string;
  licence: string;
  grantedBy: string;
  grantedAt: string;
}

export type Side = 'BUY' | 'SELL';

export interface Order {
  id: string;
  symbol: string;
  side: Side;
  quantity: number;
  price: string;
  status: 'FILLED' | 'REJECTED';
  rejectReason: string | null;
  createdAt: string;
  userId?: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface AuditEvent {
  ts: string;
  type: string;
  outcome: 'success' | 'failure' | 'denied';
  service: string;
  actorId?: string;
  actorRole?: string;
  target?: string;
  requestId?: string;
  metadata?: Record<string, string | number | boolean | null>;
  integrity: 'valid' | 'TAMPERED';
}
