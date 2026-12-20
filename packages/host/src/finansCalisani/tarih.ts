// `tahsilat_tarihi_oner`: müşterinin alan adı hizmetinin en erken dönem başlangıcı (hizmet ve ona bağlı alacaklar;
// RDAP değil). Yoksa bağlı proje/repo/klasörün ilk commit'i + 14 gün. İkisi de yoksa tarih null ve neden döner.
import { istanbulGunu } from '../finans/tarih.js';
import { FinansHatasi, type FinansServisleri } from './tipler.js';

export const ILK_COMMIT_PAYI_GUN = 14;
const GUN_MS = 86_400_000;
const GUN = /^\d{4}-\d{2}-\d{2}$/;

export interface TahsilatTarihi {
  musteriId: string;
  tarih: string | null;
  kaynak: 'alan_adi_donemi' | 'ilk_commit' | null;
  hizmetId?: string;
  projeId?: string | null;
  neden?: string;
}

type TarihKaynagi = Pick<FinansServisleri, 'musteri' | 'projeYollari' | 'ilkCommit'>;

const enErken = (gunler: readonly (string | null)[]): string | null =>
  gunler.filter((g): g is string => g !== null && GUN.test(g)).sort()[0] ?? null;

export async function tahsilatTarihiOner(s: TarihKaynagi, musteriId: string, alan?: string): Promise<TahsilatTarihi> {
  const depo = s.musteri.depo;
  const m = depo.musteri(musteriId);
  if (m === null || m.silindi_at !== null) throw new FinansHatasi('musteri_yok', 'Müşteri yansımada yok');
  const hedef = alan?.toLowerCase();
  const odemeler = depo.odemeler(musteriId).filter((o) => o.silindi_at === null);
  let secilen: { tarih: string; hizmetId: string } | null = null;
  for (const h of depo.hizmetler(musteriId)) {
    if (h.tur !== 'alan_adi' || h.silindi_at !== null) continue;
    if (hedef !== undefined && h.tanimlayici?.toLowerCase() !== hedef) continue;
    const tarih = enErken([h.donem_baslangic, ...odemeler.filter((o) => o.hizmet_id === h.id).map((o) => o.donem_baslangic)]);
    if (tarih !== null && (secilen === null || tarih < secilen.tarih)) secilen = { tarih, hizmetId: h.id };
  }
  if (secilen !== null) return { musteriId, tarih: secilen.tarih, kaynak: 'alan_adi_donemi', hizmetId: secilen.hizmetId };

  let ilk: { zaman: number; projeId: string | null } | null = null;
  for (const p of s.projeYollari(musteriId)) {
    const zaman = await s.ilkCommit(p.yol, p.projeId).catch(() => null);
    if (zaman !== null && (ilk === null || zaman < ilk.zaman)) ilk = { zaman, projeId: p.projeId };
  }
  if (ilk !== null) {
    return {
      musteriId, tarih: istanbulGunu(ilk.zaman + ILK_COMMIT_PAYI_GUN * GUN_MS), kaynak: 'ilk_commit', projeId: ilk.projeId,
    };
  }
  return {
    musteriId, tarih: null, kaynak: null,
    neden: 'Alan adı hizmetinde dönem başlangıcı yok; bağlı proje/repo da yok ya da git geçmişi okunamadı. Kullanıcıya sor.',
  };
}
