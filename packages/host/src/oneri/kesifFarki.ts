// Keşif fark kartları (saf): yalnız önceki ↔ yeni gözlem ve yansıma okunur. Hata gözlemi kart üretmez.
// Kart koşulu durum tabanlı denetlenir (`kesifKartiGecerliMi`); koşul kalkınca kart `gecersiz` olur.
import { createHash } from 'node:crypto';
import type { KesifFarkiAltTuru, KesifFarkiVerisi } from '@ofis/contracts';
import { istanbulGunu } from '../finans/tarih.js';
import type { DnsSatiri, KesifAnligi, SicilSatiri } from '../kesif/depo.js';
import type { KartTaslagi } from './depo.js';

export interface EslesenHizmet {
  id: string;
  musteriId: string;
  donemBitis: string;
  /** Kesit v1'de null: Showcase yazımı yok, kart `bilgi`. */
  revizyon: number | null;
  odeyen: string;
  yansitma: string;
}

export interface KesifFarkiGirdisi {
  alan: string;
  fqdnler: readonly string[];
  onceki: KesifAnligi;
  yeni: KesifAnligi;
  hizmet: EslesenHizmet | null;
  coolifyIpleri: ReadonlySet<string>;
  /** Bu alanın mevcut kart anahtarları (her durum); çift kartı önler. */
  mevcut: ReadonlySet<string>;
}

export const sha8 = (metin: string): string => createHash('sha256').update(metin).digest('hex').slice(0, 8);

function gun(s: SicilSatiri | null): string | null {
  if (s?.bitis == null) return null;
  const ms = Date.parse(s.bitis);
  if (!Number.isFinite(ms)) return null;
  try {
    return istanbulGunu(ms);
  } catch {
    return null;
  }
}

function liste(ham: string | undefined): string[] {
  if (ham === undefined) return [];
  try {
    const d: unknown = JSON.parse(ham);
    return Array.isArray(d) ? d.filter((x): x is string => typeof x === 'string').sort() : [];
  } catch {
    return [];
  }
}

/** Showcase bitiş yazımı yapılabilir mi: v2 revizyonu var, bizim ödeyip ayrı yansıttığımız kalem değil. */
export function bitisYazilabilir(h: EslesenHizmet | null): h is EslesenHizmet {
  return h !== null && h.revizyon !== null && !(h.odeyen === 'biz' && h.yansitma === 'ayri');
}

const kirp = (s: string | null): string | null => (s === null ? null : s.slice(0, 500));

function taslak(g: KesifFarkiGirdisi, altTur: KesifFarkiAltTuru, anahtar: string, ek: Partial<KesifFarkiVerisi>,
  kanit: string, hizmetli: boolean): KartTaslagi {
  const yazilabilir = hizmetli && bitisYazilabilir(g.hizmet);
  const veri: KesifFarkiVerisi = {
    tur: 'kesif_farki', altTur, eylem: yazilabilir ? 'showcase_bitis' : 'bilgi', alan: g.alan, fqdn: null,
    oncekiGun: null, yeniGun: null, kayitGun: null, kaynak: null, dogrulamaAt: null, oncekiDeger: null, yeniDeger: null,
    ...ek,
  };
  return {
    dedupeKey: anahtar, musteriId: hizmetli ? (g.hizmet?.musteriId ?? null) : null,
    hizmetId: hizmetli ? (g.hizmet?.id ?? null) : null, varlik: veri.fqdn ?? g.alan, veri, kanitOzeti: kanit,
  };
}

export function kesifFarklari(g: KesifFarkiGirdisi): KartTaslagi[] {
  const kartlar: KartTaslagi[] = [];
  const ekle = (k: KartTaslagi): void => { if (!g.mevcut.has(k.dedupeKey)) kartlar.push(k); };
  const s = g.yeni.sicil;
  const sicilTamam = s.son?.durum === 'tamam';
  const oncekiGun = gun(g.onceki.sicil.dogrulanmis);
  const yeniGun = gun(s.dogrulanmis);
  const sicilEk = { kaynak: s.dogrulanmis?.kaynak ?? null, dogrulamaAt: s.dogrulanmis?.gozlem_at ?? null };
  const ileriAnahtari = (yg: string): string => `kesif:bitis_ileri:${g.alan}:${yg}`;
  const farkliAnahtari = (h: EslesenHizmet, yg: string): string => `kesif:bitis_farkli:${h.id}:${yg}:${h.donemBitis}`;

  if (sicilTamam && oncekiGun !== null && yeniGun !== null && yeniGun > oncekiGun) {
    const h = g.hizmet;
    const farkli = h !== null && g.mevcut.has(farkliAnahtari(h, yeniGun));
    if (!farkli && !(h !== null && h.donemBitis === yeniGun)) {
      ekle(taslak(g, 'bitis_ileri', ileriAnahtari(yeniGun), { ...sicilEk, oncekiGun, yeniGun, kayitGun: h?.donemBitis ?? null },
        `Sicil bitişi ${oncekiGun} → ${yeniGun}`, true));
    }
  }
  if (sicilTamam && g.hizmet !== null && yeniGun !== null && yeniGun !== g.hizmet.donemBitis
    && !g.mevcut.has(ileriAnahtari(yeniGun)) && !kartlar.some((k) => k.dedupeKey === ileriAnahtari(yeniGun))) {
    ekle(taslak(g, 'bitis_farkli', farkliAnahtari(g.hizmet, yeniGun),
      { ...sicilEk, yeniGun, kayitGun: g.hizmet.donemBitis }, `Sicil ${yeniGun}, kayıt ${g.hizmet.donemBitis}`, true));
  }
  const oncekiSirket = g.onceki.sicil.dogrulanmis?.kayit_sirketi ?? null;
  const yeniSirket = s.dogrulanmis?.kayit_sirketi ?? null;
  if (sicilTamam && oncekiSirket !== null && yeniSirket !== null && oncekiSirket !== yeniSirket) {
    ekle(taslak(g, 'kayit_sirketi_degisti', `kesif:sirket:${g.alan}:${sha8(yeniSirket)}`,
      { oncekiDeger: kirp(oncekiSirket), yeniDeger: kirp(yeniSirket) }, 'Kayıt şirketi değişti', false));
  }
  const oncekiKok = g.onceki.dns.get(g.alan) ?? null;
  const yeniKok = g.yeni.dns.get(g.alan) ?? null;
  const oncekiNs = liste(oncekiKok?.ns_json);
  const yeniNs = liste(yeniKok?.ns_json);
  if (yeniKok?.durum === 'tamam' && oncekiNs.length > 0 && oncekiNs.join(',') !== yeniNs.join(',')) {
    ekle(taslak(g, 'ns_degisti', `kesif:ns:${g.alan}:${sha8(yeniNs.join(','))}`,
      { oncekiDeger: kirp(oncekiNs.join(',')), yeniDeger: kirp(yeniNs.join(',')) }, 'Ad sunucuları değişti', false));
  }
  for (const fqdn of g.fqdnler) {
    const once = liste(g.onceki.dns.get(fqdn)?.a_json);
    const yeni = g.yeni.dns.get(fqdn) ?? null;
    const yeniA = liste(yeni?.a_json);
    if (yeni?.durum !== 'tamam' || !once.some((ip) => g.coolifyIpleri.has(ip)) || yeniA.some((ip) => g.coolifyIpleri.has(ip))) continue;
    ekle(taslak(g, 'a_bizden_cikti', `kesif:a_cikti:${fqdn}:${sha8(yeniA.join(','))}`,
      { fqdn, oncekiDeger: kirp(once.join(',')), yeniDeger: kirp(yeniA.join(',')) }, 'A kaydı Coolify sunucusundan çıktı', false));
  }
  const dogrulanmisGun = gun(s.dogrulanmis);
  if (dogrulanmisGun !== null && s.sonDurumlar[0] === 'bulunamadi' && s.sonDurumlar[1] === 'bulunamadi') {
    ekle(taslak(g, 'alan_dustu', `kesif:dustu:${g.alan}:${dogrulanmisGun}`, { oncekiGun: dogrulanmisGun },
      'Sicil art arda iki kez kayıt bulamadı', false));
  }
  return kartlar;
}

const dnsHatali = (d: DnsSatiri | null | undefined): boolean => d?.durum === 'hata';

/**
 * Açık kartın koşulu bugünkü gözlemde hâlâ geçerli mi (hata gözlemi koşulu düşürmez). Bitiş kartı üretildiği
 * hizmete bağlıdır: alan adının eşleştiği hizmet değiştiyse (`kartHizmetId` ≠ güncel) kart geçersizdir.
 */
export function kesifKartiGecerliMi(v: KesifFarkiVerisi, hizmet: EslesenHizmet | null, durum: KesifAnligi,
  kartHizmetId: string | null = hizmet?.id ?? null): boolean {
  const yeniGun = gun(durum.sicil.dogrulanmis);
  const ayniHizmet = (hizmet?.id ?? null) === kartHizmetId;
  switch (v.altTur) {
    case 'bitis_ileri': return ayniHizmet && yeniGun === v.yeniGun && (hizmet === null || hizmet.donemBitis !== v.yeniGun);
    case 'bitis_farkli': return ayniHizmet && yeniGun === v.yeniGun && hizmet !== null && hizmet.donemBitis === v.kayitGun;
    case 'kayit_sirketi_degisti': return (durum.sicil.dogrulanmis?.kayit_sirketi ?? null) === v.yeniDeger;
    case 'ns_degisti': {
      const kok = durum.dns.get(v.alan);
      return dnsHatali(kok) || liste(kok?.ns_json).join(',') === v.yeniDeger;
    }
    case 'a_bizden_cikti': {
      const d = v.fqdn === null ? undefined : durum.dns.get(v.fqdn);
      return dnsHatali(d) || liste(d?.a_json).join(',') === v.yeniDeger;
    }
    case 'alan_dustu': return durum.sicil.sonDurumlar[0] !== 'tamam';
  }
}
