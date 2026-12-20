// Göreli zaman metni ve <time> bileşeni.
import { useEffect, useState, type ReactElement } from 'react';
import { zamanMetni } from '../ortak/bicim.js';

const DK = 60_000;
const SA = 60 * DK;
const GUN = 24 * SA;

export function goreliZaman(ms: number, simdi: number): string {
  const fark = simdi - ms;
  if (fark < 0 || fark >= 30 * GUN) return zamanMetni(ms);
  if (fark < DK) return 'az önce';
  if (fark < SA) return `${Math.floor(fark / DK)} dk önce`;
  if (fark < GUN) return `${Math.floor(fark / SA)} sa önce`;
  if (fark < 2 * GUN) return 'dün';
  return `${Math.floor(fark / GUN)} gün önce`;
}

export function useSimdi(aralikMs = 60_000): number {
  const [simdi, setSimdi] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setSimdi(Date.now()), aralikMs);
    return () => clearInterval(t);
  }, [aralikMs]);
  return simdi;
}

export function GoreliZaman(p: { ms: number; simdi: number }): ReactElement {
  return (
    <time dateTime={new Date(p.ms).toISOString()} title={zamanMetni(p.ms)}>
      {goreliZaman(p.ms, p.simdi)}
    </time>
  );
}
