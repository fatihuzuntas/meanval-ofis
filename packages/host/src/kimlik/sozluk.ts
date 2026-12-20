import { posix } from 'node:path';
import type { MusteriBagiTuru } from '@ofis/contracts';

export interface KimlikSozlukKaynagi {
  musteriler(): readonly { ad: string; sirket?: string | null; slug?: string | null }[];
  baglar(): readonly { tur: MusteriBagiTuru; deger: string; musteriId?: string }[];
  projeler(): readonly { id: string; ad?: string | null }[];
  repolar(): readonly { fullName: string }[];
}

export type KimlikSozlukTuru = 'MUSTERI' | 'PROJE' | 'REPO' | 'ALAN';
export type KimlikSozlugu = ReadonlyMap<string, KimlikSozlukTuru>;

/** Katlama: uyumluluk ayrışımı, Türkçe küçük harf, aksan ve görünmez biçim karakteri (`\p{Cf}`) yok. */
export function kimlikKatla(metin: string): string {
  return metin.normalize('NFKD').replace(/\p{Cf}/gu, '').toLocaleLowerCase('tr').replace(/\p{M}/gu, '').replace(/ı/g, 'i');
}

const bagTurleri: Partial<Record<MusteriBagiTuru, KimlikSozlukTuru>> = {
  proje: 'PROJE', klasor: 'PROJE', repo: 'REPO', fqdn: 'ALAN',
};

/** Unvan ekleri ve bağlaçlar (katlanmış, noktasız): tek başına kimlik sayılmaz, kısa unvanda atılır. */
const UNVAN_EKLERI = new Set(['ltd', 'sti', 'ltdsti', 'as', 'san', 'tic', 've', 'limited', 'anonim', 'sirketi', 'sirket']);
/** Ad sözcüğü olarak maskelenmeyen genel sözcükler (iş kalemi dili modele kalsın). */
const DURAK = new Set([
  ...UNVAN_EKLERI, 'bey', 'hanim', 'web', 'site', 'sitesi', 'form', 'sayfa', 'seo', 'crm', 'yazilim', 'dijital', 'medya',
  'ajans', 'grup', 'teknoloji', 'tasarim', 'bilisim', 'reklam', 'studio', 'studyo', 'danismanlik', 'hizmetleri', 'ticaret',
  'sanayi', 'the', 'and', 'company',
]);
/** Kayıtlı etiketin sağındaki kamu sonekleri (yalın liste; tam PSL değil). */
const KAMU_SONEKLERI = new Set([
  'com', 'net', 'org', 'info', 'biz', 'io', 'co', 'app', 'dev', 'me', 'tv', 'gen', 'bel', 'web', 'tr', 'k12', 'edu', 'gov', 'av',
  'dr', 'pol', 'tsk', 'name', 'tel', 'de', 'uk', 'eu', 'us', 'test', 'local',
]);

const sozcukler = (katli: string): string[] => katli.split(/[^\p{L}\p{N}]+/u).filter((s) => s !== '');

/** Unvan ekleri atılmış kısa unvan (`Yılmaz Mobilya Ltd. Şti.` → `yilmaz mobilya`). */
function kisaUnvan(katli: string): string {
  const s = sozcukler(katli);
  while (s.length > 1 && UNVAN_EKLERI.has(s.at(-1) ?? '')) s.pop();
  return s.join(' ');
}

/** Alan adının kayıtlı etiketi (`panel.yilmazmobilya.com.tr` → `yilmazmobilya`). */
export function kayitliEtiket(fqdn: string): string | null {
  const etiketler = kimlikKatla(fqdn).replace(/\.$/u, '').split('.').filter((e) => e !== '');
  while (etiketler.length > 1 && KAMU_SONEKLERI.has(etiketler.at(-1) ?? '')) etiketler.pop();
  const e = etiketler.at(-1);
  return e === undefined || e.startsWith('xn--') ? null : e;
}

/**
 * Müşterinin türev yazımları (katlanmış): tam ad, kısa unvan, slug'ın boşluklu, alt çizgili ve bitişik biçimleri,
 * adın ve unvanın 3+ harfli sözcükleri (durak listesi hariç).
 */
export function musteriTurevleri(m: { ad: string; sirket?: string | null; slug?: string | null }): string[] {
  const sonuc: string[] = [];
  for (const ham of [m.ad, m.sirket, m.slug]) {
    if (ham == null) continue;
    const katli = kimlikKatla(ham).trim().replace(/\s+/gu, ' ');
    const kisa = kisaUnvan(katli);
    sonuc.push(katli, kisa, kisa.replace(/ /gu, ''), katli.replace(/[-_]+/gu, ' '), katli.replace(/[-_\s]+/gu, ''));
    sonuc.push(...sozcukler(katli).filter((s) => [...s].length >= 3 && !DURAK.has(s)));
  }
  return sonuc;
}

/** Seçili müşterinin sıkı denetim terimleri (bitişik, 4+ karakter): maskeden kaçan yazımı son kapı yakalar. */
export function sikiTerimler(m: { ad: string; sirket?: string | null; slug?: string | null }, fqdnler: readonly string[]): string[] {
  const terimler = [...musteriTurevleri(m), ...fqdnler.flatMap((f) => kayitliEtiket(f) ?? [])]
    .map((t) => t.replace(/[^\p{L}\p{N}]+/gu, '')).filter((t) => [...t].length >= 4 && !DURAK.has(t));
  return [...new Set(terimler)];
}

export function sozlukKur(kaynak: KimlikSozlukKaynagi): KimlikSozlugu {
  const terimler = new Map<string, KimlikSozlukTuru>();
  function ekle(tur: KimlikSozlukTuru, ...degerler: (string | null | undefined)[]): void {
    for (const deger of degerler) {
      if (deger == null) continue;
      const anahtar = kimlikKatla(deger).trim().replace(/\s+/gu, ' ');
      if ([...anahtar].length >= 3 && !terimler.has(anahtar)) terimler.set(anahtar, tur);
    }
  }

  for (const m of kaynak.musteriler()) ekle('MUSTERI', m.ad, m.sirket, m.slug, ...musteriTurevleri(m));
  for (const b of kaynak.baglar()) {
    const tur = bagTurleri[b.tur];
    if (tur === undefined) continue;
    ekle(tur, b.tur === 'klasor' ? posix.basename(b.deger) : b.deger);
    if (b.tur === 'repo') ekle(tur, posix.basename(b.deger));
    if (b.tur === 'fqdn') ekle(tur, kayitliEtiket(b.deger));
  }
  for (const p of kaynak.projeler()) ekle('PROJE', p.id, p.ad);
  for (const r of kaynak.repolar()) ekle('REPO', r.fullName, posix.basename(r.fullName));

  return new Map([...terimler].sort(([a], [b]) => b.length - a.length));
}
