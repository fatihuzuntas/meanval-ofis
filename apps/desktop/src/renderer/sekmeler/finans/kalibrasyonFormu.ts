// Kalibrasyon formunun saf dönüşümü: taslak ↔ metin alanları. Kayıtlı taslakta olmayan alan host ön doldurmasından
// (`onDolgu`), o da yoksa nötr taslaktan dolar (yalnız ekranda; yazım "Öneriyi göster" ile). Boş isteğe bağlı alan null gider (asgari, aciliyet,
// KDV, bakım tarifesi); zorunlu alan boş ya da geçersizse gönderilmez, host eksik olarak işaretler.
import type { KalibrasyonTaslagi, SenaryoKodu } from '@ofis/contracts';
import { kurusMetni, tutarKurusu } from '../onay/onayMantik.js';
import { KALIBRASYON_TASLAGI } from './kalibrasyonTaslagi.js';

export interface KalibrasyonFormu {
  para: string; yil: string; saat: string; asgari: string; basamak: string; yon: string; aciliyet: string;
  bsAlt: string; bsUst: string; blAlt: string; blUst: string; tarifePara: string; tarifeYok: string; tarifeVar: string; kdv: string;
}
export type BakimKapsami = NonNullable<KalibrasyonTaslagi['bakimKapsami']>;
export interface FormDurumu {
  form: KalibrasyonFormu; kapsam: BakimKapsami; carpanlar: { yil: string; bp: string }[];
  cevaplar: Partial<Record<SenaryoKodu, string>>;
  /** En az bir alan host ön doldurmasından geldi (kayıtlı değil); ön dolgusuz boş formda false. */
  taslaktan: boolean;
}

const tutar = (k: number | null | undefined): string => (k == null ? '' : kurusMetni(k));
/** Baz puan → yüzde metni ("2000" → "20"). */
export const yuzdeMetni = (bp: number): string => (bp / 100).toString().replace('.', ',');

export function formuDoldur(kayitli: KalibrasyonTaslagi | null, onDolgu?: KalibrasyonTaslagi): FormDurumu {
  const taban: KalibrasyonTaslagi = { ...KALIBRASYON_TASLAGI, ...(onDolgu ?? {}) };
  const g: KalibrasyonTaslagi = { ...taban, ...(kayitli ?? {}) };
  // Şerit yalnız host ön doldurması gerçekten bir alan getirdiyse; nötr taslak tek başına "ön doldurma" sayılmaz.
  const dolguAnahtarlari = Object.keys(onDolgu ?? {});
  const taslaktan = dolguAnahtarlari.length > 0 && (kayitli === null || dolguAnahtarlari.some((k) => !(k in kayitli)));
  const b = g.siteBantlari;
  const t = g.bakimTarifesi;
  const cevaplar: Partial<Record<SenaryoKodu, string>> = {};
  for (const [kod, v] of Object.entries(g.cevaplar ?? {})) if (v != null) cevaplar[kod as SenaryoKodu] = kurusMetni(v);
  return {
    form: {
      para: g.paraBirimi ?? '', yil: g.bazYil?.toString() ?? '', saat: tutar(g.saatlikKurus), asgari: tutar(g.asgariEkIsKurus),
      basamak: tutar(g.yuvarlamaKurus), yon: g.yuvarlamaYonu ?? '', aciliyet: g.aciliyetBp?.toString() ?? '',
      bsAlt: tutar(b?.backendsiz.altKurus), bsUst: tutar(b?.backendsiz.ustKurus), blAlt: tutar(b?.backendli.altKurus),
      blUst: tutar(b?.backendli.ustKurus), tarifePara: t?.paraBirimi ?? 'TRY', tarifeYok: tutar(t?.backendsizKurus),
      tarifeVar: tutar(t?.backendliKurus), kdv: g.kdvOraniBp == null ? '' : yuzdeMetni(g.kdvOraniBp),
    },
    kapsam: g.bakimKapsami ?? [],
    carpanlar: Object.entries(g.yilCarpanlari ?? {}).map(([yil, bp]) => ({ yil, bp: String(bp) })),
    cevaplar,
    taslaktan,
  };
}

const paraMi = (p: string): p is 'TRY' | 'USD' | 'EUR' => p === 'TRY' || p === 'USD' || p === 'EUR';

/** "20" ya da "20,5" yüzde → baz puan (0..10000); geçersiz null. */
export function kdvBazPuani(metin: string): number | null {
  const t = metin.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return null;
  const bp = Math.round(Number(t) * 100);
  return bp <= 10_000 ? bp : null;
}

function bant(alt: string, ust: string): { altKurus: number; ustKurus: number } | null {
  const a = tutarKurusu(alt);
  const u = tutarKurusu(ust);
  return a !== null && u !== null && a < u ? { altKurus: a, ustKurus: u } : null;
}

export function girdiKur(d: Omit<FormDurumu, 'taslaktan'>): KalibrasyonTaslagi {
  const f = d.form;
  const girdi: KalibrasyonTaslagi = { cevaplar: {}, yilCarpanlari: {}, bakimKapsami: d.kapsam, aciliyetBp: f.aciliyet ? Number(f.aciliyet) : null };
  if (paraMi(f.para)) girdi.paraBirimi = f.para;
  if (/^\d{4}$/.test(f.yil)) girdi.bazYil = Number(f.yil);
  const s = tutarKurusu(f.saat);
  const b = tutarKurusu(f.basamak);
  if (s !== null) girdi.saatlikKurus = s;
  if (b !== null) girdi.yuvarlamaKurus = b;
  const a = tutarKurusu(f.asgari);
  if (f.asgari.trim() === '') girdi.asgariEkIsKurus = null;
  else if (a !== null) girdi.asgariEkIsKurus = a;
  if (f.yon === 'yukari' || f.yon === 'en_yakin') girdi.yuvarlamaYonu = f.yon;
  const backendsiz = bant(f.bsAlt, f.bsUst);
  const backendli = bant(f.blAlt, f.blUst);
  if (backendsiz !== null && backendli !== null) girdi.siteBantlari = { backendsiz, backendli };
  const ty = tutarKurusu(f.tarifeYok);
  const tv = tutarKurusu(f.tarifeVar);
  if (f.tarifeYok.trim() === '' && f.tarifeVar.trim() === '') girdi.bakimTarifesi = null;
  else if (ty !== null && tv !== null && paraMi(f.tarifePara)) girdi.bakimTarifesi = { paraBirimi: f.tarifePara, backendsizKurus: ty, backendliKurus: tv };
  const kdv = kdvBazPuani(f.kdv);
  if (f.kdv.trim() === '') girdi.kdvOraniBp = null;
  else if (kdv !== null) girdi.kdvOraniBp = kdv;
  for (const [kod, deger] of Object.entries(d.cevaplar)) {
    const k = tutarKurusu(deger);
    if (k !== null && girdi.cevaplar) girdi.cevaplar[kod as SenaryoKodu] = k;
  }
  for (const c of d.carpanlar) if (c.yil && c.bp && girdi.yilCarpanlari) girdi.yilCarpanlari[c.yil] = Number(c.bp);
  return girdi;
}
