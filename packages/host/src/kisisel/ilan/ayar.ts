// İş ilanı ayarı çözümleyici (saf): ofis.yaml varsayılanları ve şirket adresinden kaynak eşleme.
// Şemada bulunmayan varsayılanlar burada uygulanır; geçersiz şirket adresleri ayıklanır (4 Ara 2026, kullanıcı: LinkedIn serbest).
import { ilanSirketAdresiHatasi, type IlanAyari, type IlanHazirKaynak } from '@ofis/contracts';
import type { SirketKaynagi } from './uyum.js';

export const VARSAYILAN_ILAN_KONU = 'is-arama';
export const VARSAYILAN_ARALIK_GUN = 3;
export const VARSAYILAN_ESIK_PUAN = 60;
export const VARSAYILAN_EN_COK_BASVURU = 3;
export const VARSAYILAN_HAZIR_KAYNAKLAR: readonly IlanHazirKaynak[] = ['kariyer_net', 'kariyer_kapisi', 'iskur', 'linkedin'];

export interface CozulmusSirket extends SirketKaynagi {
  ad: string;
  adres: string;
}

export interface CozulmusIlanAyari {
  etkin: boolean;
  hesap: string | null;
  konu: string;
  aralikGun: number;
  kaynaklar: readonly IlanHazirKaynak[];
  sirketler: readonly CozulmusSirket[];
  anahtarKelimeler: readonly string[];
  konumlar: readonly string[];
  olcutler: readonly string[];
  esikPuan: number;
  enCokBasvuru: number;
}

/** Şirket kariyer adresini `kaynakDenetle` ile uyumlu `{ id, anaMakine, yolOneki? }` biçimine çevirir. */
export function sirketKaynagiCoz(s: { id: string; ad: string; adres: string }): CozulmusSirket | null {
  const adres = s.adres.trim();
  if (ilanSirketAdresiHatasi(adres) !== null) return null;
  const u = new URL(adres);
  // `kaynakDenetle` `www.` önekini otomatik kabul ettiğinden ana makine `www.` olmadan saklanır.
  const anaMakine = u.hostname.toLowerCase().replace(/\.+$/, '').replace(/^www\./, '');
  if (anaMakine === '') return null;
  const yol = u.pathname.replace(/\/+$/, '');
  const temel = { id: s.id, ad: s.ad.trim(), adres, anaMakine };
  return yol === '' ? temel : { ...temel, yolOneki: yol };
}

function tekilListe(degerler: readonly string[] | undefined): string[] {
  if (degerler === undefined) return [];
  const sonuc: string[] = [];
  const gorulen = new Set<string>();
  for (const ham of degerler) {
    const t = ham.trim();
    if (t === '' || gorulen.has(t)) continue;
    gorulen.add(t);
    sonuc.push(t);
  }
  return sonuc;
}

/** `kisisel.ilan` ayarını varsayılanlarıyla çözer; verilmezse kapalı varsayılan döner. */
export function ilanAyariCoz(ayar?: IlanAyari): CozulmusIlanAyari {
  const kaynaklar: IlanHazirKaynak[] = ayar?.kaynaklar === undefined
    ? [...VARSAYILAN_HAZIR_KAYNAKLAR]
    : [...new Set(ayar.kaynaklar)];

  const sirketler: CozulmusSirket[] = [];
  const sirketIdleri = new Set<string>();
  for (const ham of ayar?.sirketler ?? []) {
    if (sirketIdleri.has(ham.id)) continue;
    const coz = sirketKaynagiCoz(ham);
    if (coz === null) continue;
    sirketIdleri.add(coz.id);
    sirketler.push(coz);
  }

  return {
    etkin: ayar?.etkin === true,
    hesap: ayar?.hesap ?? null,
    konu: ayar?.konu ?? VARSAYILAN_ILAN_KONU,
    aralikGun: ayar?.aralikGun ?? VARSAYILAN_ARALIK_GUN,
    kaynaklar,
    sirketler,
    anahtarKelimeler: tekilListe(ayar?.arama?.anahtarKelimeler),
    konumlar: tekilListe(ayar?.arama?.konumlar),
    olcutler: tekilListe(ayar?.olcutler),
    esikPuan: ayar?.esikPuan ?? VARSAYILAN_ESIK_PUAN,
    enCokBasvuru: ayar?.enCokBasvuru ?? VARSAYILAN_EN_COK_BASVURU,
  };
}
