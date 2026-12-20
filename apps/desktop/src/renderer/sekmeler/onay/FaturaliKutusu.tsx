import { kdvSatiri } from './kdv.js';

/** "Faturalı iş" kutusu ve işaretliyken onaylanacak net bedel üzerinden KDV satırı (yalnız gösterim). */
export function FaturaliKutusu({ faturali, setFaturali, net, bp, para }: { faturali: boolean; setFaturali: (b: boolean) => void; net: number | null; bp: number | null | undefined; para: string }) {
  const satir = faturali ? kdvSatiri(net, bp, para) : null;
  return <><label><input type="checkbox" checked={faturali} onChange={(e) => setFaturali(e.target.checked)} /> Faturalı iş</label>{satir !== null && <p role="status">{satir}</p>}</>;
}
