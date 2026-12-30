/**
 * Shared catalogue hook: sectors + products, cached for 5 minutes (reference
 * data changes rarely). Every page uses the same query keys, so the data is
 * fetched once per session.
 */
import { useQuery } from '@tanstack/react-query';
import { tradingApi } from '../api/endpoints';
import type { Instrument, SectorCode } from '../api/types';

/** Fallback labels so the UI reads well even before /sectors has loaded. */
export const SECTOR_LABELS: Record<SectorCode | 'OTHER', string> = {
  RICE: 'Rice Trading',
  AGRI: 'Agricultural Trading',
  PAPER: 'Paper Recycling',
  CONSUMER: 'Consumer Products',
  LOGISTICS: 'International Logistics',
  AFRICA_SC: 'Africa Supply Chain',
  OTHER: 'Other (retired products)',
};

/** Human names for licence codes returned by the API. */
export const LICENCE_LABELS: Record<string, string> = {
  SFC_LICENCE: 'Safe Food for Canadians (SFC) licence',
};
export const licenceName = (code: string) => LICENCE_LABELS[code] ?? code.replaceAll('_', ' ').toLowerCase();

/** "India → Toronto, Canada"; a service with no origin shows just its location. */
export const laneOf = (p: { origin: string | null; destination: string | null }) =>
  p.origin && p.destination ? `${p.origin} → ${p.destination}` : (p.destination ?? p.origin ?? '');

export function useCatalog() {
  const sectors = useQuery({ queryKey: ['sectors'], queryFn: tradingApi.sectors, staleTime: 5 * 60_000 });
  const instruments = useQuery({ queryKey: ['instruments'], queryFn: tradingApi.instruments, staleTime: 5 * 60_000 });
  const bySymbol = new Map<string, Instrument>((instruments.data?.instruments ?? []).map((i) => [i.symbol, i]));
  return {
    sectors: sectors.data?.sectors ?? [],
    instruments: instruments.data?.instruments ?? [],
    product: (symbol: string) => bySymbol.get(symbol),
    sectorName: (code: string) => SECTOR_LABELS[code as SectorCode] ?? code,
    isPending: sectors.isPending || instruments.isPending,
    error: sectors.error ?? instruments.error,
  };
}
