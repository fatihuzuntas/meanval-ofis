// `fatura_toplu_gerekmez`: açık toplu muafiyet kartı `oneriId` ve kalem özetiyle (modelin okuduğu küme) sabitlenir;
// başlangıçta küme değiştiyse yazım yapılmaz, onaylanan küme dışına çıkılmaz. Kalemler tek tek finans kuyruğundan
// yazılır: her POST arasında hız aralığı, 429'da bekleyip yeniden deneme; muafiyeti yazılmış kalem atlanır (kaldığı
// yerden). Kart kullanıcının kalkan onayından geçer; işlem tavandan bir kez düşer.
import { createHash } from 'node:crypto';
import { FinansHatasi, type FinansServisleri } from './tipler.js';
import type { FinansYazici, YazimDurumu } from './yazim.js';

/** Kalem kümesinin özeti: sıralı alacak kimliklerinin sha256'sı (base64url, 22 karakter). */
export function kalemOzeti(odemeIdleri: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify([...odemeIdleri].map((x) => x.toLowerCase()).sort())).digest('base64url').slice(0, 22);
}

/** Açık toplu kartın alacak kimlikleri; kart yoksa ya da kapalıysa null. */
export function topluKalemleri(s: Pick<FinansServisleri, 'db'>, oneriId: number): string[] | null {
  const satir = s.db.get<{ veri_json: string }>(`SELECT veri_json FROM musteri_oneri WHERE id = ? AND tur = 'fatura_toplu_muaf'
    AND durum IN ('acik', 'onay_bekliyor')`, oneriId);
  if (satir === undefined) return null;
  try {
    const v: unknown = JSON.parse(satir.veri_json);
    const ids = typeof v === 'object' && v !== null && 'odemeIdleri' in v && Array.isArray(v.odemeIdleri) ? v.odemeIdleri : null;
    return ids?.filter((x): x is string => typeof x === 'string') ?? null;
  } catch {
    return null;
  }
}

export interface TopluSonucu {
  oneriId: number;
  durum: 'tamam' | 'durdu' | YazimDurumu;
  tamam: string[];
  atlandi: string[];
  neden?: string;
}

export async function topluGerekmez(
  s: FinansServisleri, yazici: FinansYazici, p: { oneriId: number; kalemOzeti: string; gerekce: string },
): Promise<TopluSonucu> {
  const sabit = (): string[] => {
    const k = topluKalemleri(s, p.oneriId);
    if (k === null) throw new FinansHatasi('kart_yok', 'Açık toplu muafiyet kartı yok');
    if (kalemOzeti(k) !== p.kalemOzeti) throw new FinansHatasi('kart_degisti', 'Kartın alacak kümesi değişti; kartlar ile yeniden oku');
    return k;
  };
  const kalemler = sabit();
  yazici.hakAl();
  const r: TopluSonucu = { oneriId: p.oneriId, durum: 'tamam', tamam: [], atlandi: [] };
  if (!yazici.dogrudanMi(null)) {
    yazici.niyetYaz(p.oneriId, { eylem: 'showcase_fatura_toplu_gerekmez', gerekce: p.gerekce });
    return { ...r, durum: 'kart_acildi' };
  }
  for (const id of kalemler) {
    const o = s.musteri.depo.odeme(id);
    if (o === null || o.silindi_at !== null || o.fatura_muaf_gerekce !== null || o.fatura_id !== null) {
      r.atlandi.push(id);
      continue;
    }
    const y = await yazici.faturaGerekmez(id, p.gerekce, null, false);
    if (y.durum !== 'uygulandi') return { ...r, durum: 'durdu', neden: y.hata ?? y.durum };
    r.tamam.push(id);
  }
  await s.musteri.esitleTaze().catch(() => undefined);
  return r;
}
