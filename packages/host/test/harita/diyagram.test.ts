// Kod haritası diyagram kapısı: Mermaid blokları silinir, bozulur ya da durum makineleri enum'dan
// koparsa kırmızı olur.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GOREV_DURUMLARI, IntakeKayitAsamasiSemasi, KOSU_KAYIT_DURUMLARI, NetlestirmeKartDurumuSemasi, PROC_DURUMLARI,
  PROJE_DURUMLARI,
} from '@ofis/contracts';
import { describe, expect, it } from 'vitest';

const KOK = fileURLToPath(new URL('../../../../', import.meta.url));
const HARITA = join(KOK, 'docs/harita');
const kaynak = (yol: string): string => readFileSync(join(KOK, yol), 'utf8');

interface Blok {
  readonly dosya: string;
  /** Bloktan önceki son `#` başlığı. */
  readonly baslik: string;
  readonly tur: string;
  readonly satirlar: readonly string[];
}

/** Haritadaki bütün ```mermaid bloklarını başlıklarıyla döndürür. */
function bloklar(dosya: string): Blok[] {
  const sonuc: Blok[] = [];
  let baslik = '';
  let icerik: string[] | null = null;
  for (const satir of readFileSync(join(HARITA, dosya), 'utf8').split('\n')) {
    if (icerik === null) {
      if (/^#{1,6} /.test(satir)) baslik = satir;
      else if (satir.startsWith('```mermaid')) icerik = [];
      continue;
    }
    if (satir.startsWith('```')) {
      const tur = (icerik.find((s) => s.trim() !== '') ?? '').trim().split(/\s+/)[0] ?? '';
      sonuc.push({ dosya, baslik, tur, satirlar: icerik });
      icerik = null;
    } else icerik.push(satir);
  }
  if (icerik !== null) throw new Error(`docs/harita/${dosya}: kapanmamış mermaid bloğu`);
  return sonuc;
}

const DOSYALAR = readdirSync(HARITA).filter((d) => d.endsWith('.md')).sort();
const TUM_BLOKLAR = DOSYALAR.flatMap(bloklar);

/** stateDiagram satırlarındaki durum kimlikleri (`[*]` hariç). */
function durumlar(b: Blok): Set<string> {
  const adlar = new Set<string>();
  for (const ham of b.satirlar.slice(1)) {
    const satir = ham.trim();
    if (satir === '' || satir.startsWith('%%')) continue;
    const not = /^note\s+(?:left|right)\s+of\s+([A-Za-z0-9_]+)/.exec(satir);
    if (not?.[1] !== undefined) {
      adlar.add(not[1]);
      continue;
    }
    const govde = satir.split(':')[0] ?? '';
    for (const parca of govde.split('-->')) {
      const ad = parca.trim();
      if (ad !== '[*]' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(ad)) adlar.add(ad);
    }
  }
  return adlar;
}

/** `type <ad> = 'a' | 'b';` birleşim literalleri (çalışma anı dizisi olmayan durum tipleri için). */
function birlesimDegerleri(yol: string, ad: string): string[] {
  const m = new RegExp(`\\btype ${ad}\\s*=([^;]*);`).exec(kaynak(yol));
  return [...(m?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1] ?? '');
}

/** `CREATE TABLE <tablo>(` ifadesi içindeki `CHECK(<sutun> IN (...))` değerleri. */
function checkDegerleri(yol: string, tablo: string, sutun: string): string[] {
  const metin = kaynak(yol);
  const bas = metin.search(new RegExp(`CREATE TABLE (?:IF NOT EXISTS )?${tablo}\\s*\\(`));
  if (bas < 0) return [];
  const son = metin.indexOf('CREATE TABLE', bas + 1);
  const govde = metin.slice(bas, son < 0 ? undefined : son);
  const m = new RegExp(`CHECK\\s*\\(\\s*${sutun}\\s+IN\\s*\\(([^)]*)\\)`).exec(govde);
  return [...(m?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1] ?? '');
}

// Enum → durumlar.md'de başlığında adı geçen stateDiagram-v2 bloğu. Sözleşmede dizisi olmayanlar kaynaktan okunur.
const DURUM_ENUMLARI: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['GOREV_DURUMLARI', GOREV_DURUMLARI],
  ['KOSU_KAYIT_DURUMLARI', KOSU_KAYIT_DURUMLARI],
  ['PROJE_DURUMLARI', PROJE_DURUMLARI],
  ['PROC_DURUMLARI', PROC_DURUMLARI],
  ['IntakeKayitAsamasiSemasi', IntakeKayitAsamasiSemasi.options],
  ['approval.status', checkDegerleri('packages/host/src/migrations/001_cekirdek.ts', 'approval', 'status')],
  ['OutboxDurumu', birlesimDegerleri('packages/host/src/outbox/depo.ts', 'OutboxDurumu')],
  ['EslemeDurumu', birlesimDegerleri('packages/role/src/cihaz/esleme.ts', 'EslemeDurumu')],
  ['NetlestirmeKartDurumuSemasi', NetlestirmeKartDurumuSemasi.options],
];

// Dosya → tür deseni ve en az blok sayısı (24 Kas 2026 ölçümü; yalnız yükseltilir).
const ENVANTER: ReadonlyArray<readonly [string, RegExp, number]> = [
  ['README.md', /^flowchart$/, 1],
  ['akislar.md', /^(sequenceDiagram|flowchart)$/, 11],
  ['akislar-musteri.md', /^sequenceDiagram$/, 2],
  ['durumlar.md', /^stateDiagram-v2$/, 8],
  ['cep.md', /^(sequenceDiagram|flowchart)$/, 4],
  ['veri-ofis-db.md', /^erDiagram$/, 3],
  ['veri-kisisel.md', /^erDiagram$/, 1],
  ['paketler.md', /^erDiagram$/, 2],
  ['masaustu.md', /^flowchart$/, 2],
  ['host.md', /^classDiagram$/, 1],
];

// Diyagramsız harita dosyaları (tablo/liste); her harita dosyası ya ENVANTER'de ya burada olmalı.
const DIYAGRAMSIZ: ReadonlySet<string> = new Set(['rpc.md', 'host-dosyalar.md', 'masaustu-dosyalar.md', 'terminal.md']);

const BILINEN_TURLER: ReadonlySet<string> = new Set([
  'flowchart', 'graph', 'sequenceDiagram', 'stateDiagram-v2', 'stateDiagram', 'erDiagram', 'classDiagram',
]);

/** Satırda açılış/kapanış ayraçları ve çift tırnak dengeli mi. */
function dengeli(satir: string): boolean {
  if ((satir.match(/"/g) ?? []).length % 2 !== 0) return false;
  // Tırnak içi etiket metni ayraç sayımına girmez.
  const dis = satir.replace(/"[^"]*"/g, '');
  const say = (c: string): number => dis.split(c).length - 1;
  return say('[') === say(']') && say('(') === say(')') && say('{') === say('}');
}

describe('kod haritası diyagramları', () => {
  it.each(DURUM_ENUMLARI)('%s değerleri durumlar.md diyagramıyla iki yönlü tutar', (ad, degerler) => {
    expect(degerler.length, `${ad}: kaynaktan durum değeri okunamadı`).toBeGreaterThanOrEqual(3);
    const adaylar = TUM_BLOKLAR.filter(
      (b) => b.dosya === 'durumlar.md' && b.tur === 'stateDiagram-v2' && b.baslik.includes(`\`${ad}\``),
    );
    expect(adaylar, `durumlar.md: başlığında \`${ad}\` geçen tek stateDiagram-v2 bloğu olmalı`).toHaveLength(1);
    const diyagram = durumlar(adaylar[0] as Blok);
    const eksik = degerler.filter((d) => !diyagram.has(d));
    const fazla = [...diyagram].filter((d) => !degerler.includes(d)).sort();
    expect(eksik, `durumlar.md ${ad}: diyagramda olmayan durumlar`).toEqual([]);
    expect(fazla, `durumlar.md ${ad}: enum'da olmayan durumlar`).toEqual([]);
  });

  it.each(ENVANTER)('%s içinde %s türünde en az %i blok var', (dosya, tur, enAz) => {
    const sayi = TUM_BLOKLAR.filter((b) => b.dosya === dosya && tur.test(b.tur)).length;
    expect(sayi, `docs/harita/${dosya}: diyagram silindi mi?`).toBeGreaterThanOrEqual(enAz);
  });

  it('her harita dosyası envanterde ya da diyagramsız listede', () => {
    const bilinen = new Set([...ENVANTER.map(([d]) => d), ...DIYAGRAMSIZ]);
    const eksik = DOSYALAR.filter((d) => !bilinen.has(d));
    const kayip = [...bilinen].filter((d) => !DOSYALAR.includes(d)).sort();
    expect(eksik, 'diyagram.test.ts ENVANTER ya da DIYAGRAMSIZ listesine ekle').toEqual([]);
    expect(kayip, 'docs/harita içinde olmayan dosya listede').toEqual([]);
  });

  it.each([...DIYAGRAMSIZ])('%s diyagramsız kalır (diyagram eklenirse ENVANTER\'e taşı)', (dosya) => {
    expect(TUM_BLOKLAR.filter((b) => b.dosya === dosya)).toHaveLength(0);
  });

  it('her mermaid bloğu bilinen türle başlar', () => {
    const bilinmeyen = TUM_BLOKLAR.filter((b) => !BILINEN_TURLER.has(b.tur)).map((b) => `${b.dosya} ${b.baslik}: ${b.tur}`);
    expect(TUM_BLOKLAR.length).toBeGreaterThan(0);
    expect(bilinmeyen).toEqual([]);
  });

  it('flowchart ve stateDiagram satırlarında ayraç ve tırnak dengeli', () => {
    const bozuk: string[] = [];
    for (const b of TUM_BLOKLAR.filter((x) => /^(flowchart|graph|stateDiagram)/.test(x.tur))) {
      for (const satir of b.satirlar) if (!dengeli(satir)) bozuk.push(`${b.dosya} ${b.baslik}: ${satir.trim()}`);
    }
    expect(bozuk, `dengesiz satırlar:\n${bozuk.join('\n')}`).toEqual([]);
  });

  it('sequenceDiagram bloklarında alt/opt/loop/par sayısı end sayısına eşit', () => {
    const bozuk: string[] = [];
    for (const b of TUM_BLOKLAR.filter((x) => x.tur === 'sequenceDiagram')) {
      const ac = b.satirlar.filter((s) => /^\s*(alt|opt|loop|par|critical|break|rect)\b/.test(s)).length;
      const kapa = b.satirlar.filter((s) => /^\s*end\s*$/.test(s)).length;
      if (ac !== kapa) bozuk.push(`${b.dosya} ${b.baslik}: ${ac} açılış, ${kapa} end`);
    }
    expect(bozuk).toEqual([]);
  });
});
