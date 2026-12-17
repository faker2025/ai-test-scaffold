export type Provider = 'OP' | 'EB';
export type Kind = 'single' | 'double';
export type Leg = { home: string; away: string; odds: string; pick?: string };
export type Slip = { provider: Provider; kind: Kind; amount: number; legs: Leg[] };
export type Order = Slip & { at: number; ticket?: string };

export const providers = ['OP', 'EB'] as const;
export const kinds = ['single', 'double'] as const;
export const labelOf = (provider: Provider, kind: Kind) => provider + (kind === 'single' ? ' 单关' : ' 2 串 1');
