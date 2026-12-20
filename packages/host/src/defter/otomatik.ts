// Defterin otomatik satırları: olay kopyalamadan, sorgu anında mevcut tablolardan kurulur.
import {
  GOREV_DURUMLARI, ProjeDurumuSemasi, ProjeGecisKaynagiSemasi, type DefterSatiri, type GorevArayuzu, type OfisYaml,
} from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../db.js';

const BASLIK_UZUNLUGU = 120;
const GorevDurumuSemasi = z.enum(GOREV_DURUMLARI);

function ust(once: number | undefined): number {
  return once ?? Number.MAX_SAFE_INTEGER;
}

/** Prompt'un ilk satırı, kısaltılmış. */
export function baslikKisalt(metin: string): string | null {
  const ilk = metin.trim().split('\n', 1)[0]?.trim() ?? '';
  if (ilk.length === 0) return null;
  return ilk.length > BASLIK_UZUNLUGU ? `${ilk.slice(0, BASLIK_UZUNLUGU - 1)}…` : ilk;
}

/** Sınırlı okuma için ham satır: zaman ve tam defter kimliği (`oto:<tur>:<id>`, metin sırası). */
interface Ham { zaman: number; kimlik: string }
type Okuyucu<H extends Ham> = (alt: number, esit: number | null, kimlik: string | null, gerek: number) => H[];

// Her kaynak sorgusunun ortak imleç süzgeci ve sırası; parametreler `alt, esit, kimlik` sonra `LIMIT ?`.
function imlecSql(zaman: string, kimlik: string): string {
  return `(${zaman} < ? OR (${zaman} = ? AND ${kimlik} < ?)) ORDER BY ${zaman} DESC, ${kimlik} DESC LIMIT ?`;
}

/**
 * Kaynağı defter sırasıyla okur. `siniri` verilirse en çok o kadar geçerli satır döner; dönüştürülemeyen
 * satır elenirse son okunan ham satırdan eksik kadar okunur (depo.ts `tasListele` deseni). Sınırsız tek sorgu.
 */
function sinirliOku<H extends Ham>(
  oku: Okuyucu<H>, donustur: (h: H) => DefterSatiri | null, once: number | undefined, siniri: number | undefined,
  imlec: DefterImleci | undefined,
): DefterSatiri[] {
  const sonuc: DefterSatiri[] = [];
  let alt = imlec?.once ?? ust(once);
  let esit: number | null = imlec?.once ?? null;
  let kimlik: string | null = imlec?.oncekiId ?? null;
  for (;;) {
    const gerek = siniri === undefined ? -1 : siniri - sonuc.length;
    if (gerek === 0) return sonuc;
    const satirlar = oku(alt, esit, kimlik, gerek);
    for (const h of satirlar) {
      const satir = donustur(h);
      if (satir !== null) sonuc.push(satir);
    }
    const son = satirlar.at(-1);
    if (siniri === undefined || son === undefined || satirlar.length < gerek || sonuc.length >= siniri) return sonuc;
    alt = son.zaman;
    esit = son.zaman;
    kimlik = son.kimlik;
  }
}

interface DurumHam extends Ham { from_status: string | null; to_status: string; source: string }
const DURUM_SQL = `SELECT at AS zaman, ('oto:durum:' || id) AS kimlik, from_status, to_status, source
  FROM project_transition WHERE project_id = ? AND ${imlecSql('at', "('oto:durum:' || id)")}`;

function durumSatirlari(
  db: Db, projeId: string, once: number | undefined, siniri: number | undefined, imlec: DefterImleci | undefined,
): DefterSatiri[] {
  const oku: Okuyucu<DurumHam> = (alt, esit, kimlik, gerek) => db.all<DurumHam>(DURUM_SQL, projeId, alt, esit, kimlik, gerek);
  return sinirliOku(oku, (s) => {
    const onceki = s.from_status === null ? null : ProjeDurumuSemasi.safeParse(s.from_status).data;
    const durum = ProjeDurumuSemasi.safeParse(s.to_status).data;
    const kaynak = ProjeGecisKaynagiSemasi.safeParse(s.source).data;
    if (onceki === undefined || durum === undefined || kaynak === undefined) return null;
    return {
      id: s.kimlik, kaynak: 'otomatik', zaman: s.zaman, baslik: null, revizyon: null,
      icerik: { tur: 'durum', onceki, durum, kaynak },
    };
  }, once, siniri, imlec);
}

interface GorevSatiri {
  id: string; created_at: number; source: string; prompt: string; status: string; sensitivity: string; cep: number;
  bas: number | null; bit: number | null; maliyet: number | null; tok_in: number | null; tok_out: number | null; sayi: number;
  provider: string | null; account_id: string | null; model: string | null; session_id: string | null;
}
/** `(zaman,id)` imleci; `oncekiId` herhangi bir kaynağın satır kimliği olabilir. */
export interface DefterImleci { once: number; oncekiId: string }
/** Eski ad; tüm kaynaklar için `DefterImleci` kullanılır. */
export type GorevImleci = DefterImleci;
interface SonKosu { provider: string; account_id: string; model: string | null; session_id: string | null }

function arayuz(g: GorevSatiri): GorevArayuzu {
  if (g.cep === 1) return 'cep';
  return g.source === 'rutin' ? 'rutin' : 'masaustu';
}

function negatifsiz(n: number | null): number | null {
  return n === null || !Number.isFinite(n) || n < 0 ? null : Math.trunc(n);
}

const DURUM_YERLERI = GOREV_DURUMLARI.map(() => '?').join(', ');

// Tek sorgu: görev başına toplamlar ve son koşu (görev sayısından bağımsız sorgu sayısı).
// Dış ORDER BY şart: CTE sırası birleşimden sonra garanti değil, akış son satırı imleç yapar.
// `g` sınırı (LIMIT ?, -1 = sınırsız) proje, durum ve imleç süzgecinden sonra, defter sırasıyla uygulanır.
// İmleç: `created_at < ?` ya da eşit ms'de tam satır kimliği (`oto:gorev:<id>`) imleç kimliğinden küçük.
const GOREV_SQL = `WITH g AS (
    SELECT t.id, t.created_at, t.source, t.prompt, t.status, t.sensitivity,
      EXISTS (SELECT 1 FROM mobil_is m WHERE m.gorev_id = t.id) AS cep
    FROM task t
    WHERE (t.created_at < ? OR (t.created_at = ? AND ('oto:gorev:' || t.id) < ?)) AND t.status IN (${DURUM_YERLERI})
      AND EXISTS (SELECT 1 FROM step s WHERE s.task_id = t.id AND s.project_id = ?)
    ORDER BY t.created_at DESC, t.id DESC LIMIT ?
  ), k AS (
    SELECT s.task_id, r.started_at, r.ended_at, r.cost_usd, r.tok_in, r.tok_out, r.id,
      r.provider, r.account_id, r.model, r.session_id,
      ROW_NUMBER() OVER (PARTITION BY s.task_id
        ORDER BY COALESCE(r.started_at, 0) DESC, s.idx DESC, r.attempt DESC) AS sira
    FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id IN (SELECT id FROM g)
  ), top AS (
    SELECT task_id, MIN(started_at) AS bas, MAX(ended_at) AS bit, SUM(cost_usd) AS maliyet,
      SUM(tok_in) AS tok_in, SUM(tok_out) AS tok_out, COUNT(id) AS sayi
    FROM k GROUP BY task_id
  )
  SELECT g.*, top.bas, top.bit, top.maliyet, top.tok_in, top.tok_out, COALESCE(top.sayi, 0) AS sayi,
    son.provider, son.account_id, son.model, son.session_id
  FROM g LEFT JOIN top ON top.task_id = g.id LEFT JOIN k son ON son.task_id = g.id AND son.sira = 1
  ORDER BY g.created_at DESC, g.id DESC`;

function gorevSatirlari(
  db: Db, projeId: string, once: number | undefined, ayar: OfisYaml | null, siniri: number | undefined,
  imlec: DefterImleci | undefined,
): DefterSatiri[] {
  const alt = imlec?.once ?? ust(once);
  const gorevler = db.all<GorevSatiri>(
    GOREV_SQL, alt, imlec?.once ?? null, imlec?.oncekiId ?? null, ...GOREV_DURUMLARI, projeId, siniri ?? -1,
  );
  const etiketler = new Map((ayar?.hesaplar ?? []).map((h) => [h.id, h.etiket ?? null]));
  return gorevler.flatMap((g) => {
    const durum = GorevDurumuSemasi.safeParse(g.status).data;
    if (durum === undefined) return [];
    const son: SonKosu | undefined = g.provider === null || g.account_id === null ? undefined
      : { provider: g.provider, account_id: g.account_id, model: g.model, session_id: g.session_id };
    const gizli = g.sensitivity !== 'is';
    const sure = g.bas !== null && g.bit !== null && g.bit >= g.bas ? g.bit - g.bas : null;
    const maliyet = g.maliyet;
    return [{
      id: `oto:gorev:${g.id}`, kaynak: 'otomatik' as const, zaman: g.created_at,
      baslik: gizli ? null : baslikKisalt(g.prompt), revizyon: null,
      icerik: {
        tur: 'gorev' as const, gorevId: g.id, durum, arayuz: arayuz(g), gizli,
        saglayici: son?.provider ?? null, hesapId: son?.account_id ?? null,
        hesapEtiket: son === undefined ? null : (etiketler.get(son.account_id) ?? null),
        model: son?.model ?? null, oturumId: son?.session_id ?? null, sureMs: sure,
        maliyetUsd: maliyet !== null && Number.isFinite(maliyet) && maliyet >= 0 ? maliyet : null,
        tokenGirdi: negatifsiz(g.tok_in), tokenCikti: negatifsiz(g.tok_out),
        kosuSayisi: g.sayi,
      },
    }];
  });
}

interface EylemHam extends Ham { task_id: string; kind: 'git.push' | 'deploy' }
const EYLEM_SQL = `SELECT decided_at AS zaman, ('oto:eylem:' || id) AS kimlik, task_id, kind FROM proposal
  WHERE project_id = ? AND status = 'yurutuldu' AND kind IN ('git.push', 'deploy') AND decided_at IS NOT NULL
    AND ${imlecSql('decided_at', "('oto:eylem:' || id)")}`;

function eylemSatirlari(
  db: Db, projeId: string, once: number | undefined, siniri: number | undefined, imlec: DefterImleci | undefined,
): DefterSatiri[] {
  const oku: Okuyucu<EylemHam> = (alt, esit, kimlik, gerek) => db.all<EylemHam>(EYLEM_SQL, projeId, alt, esit, kimlik, gerek);
  return sinirliOku(oku, (s) => ({
    id: s.kimlik, kaynak: 'otomatik', zaman: s.zaman, baslik: null, revizyon: null,
    icerik: { tur: 'eylem', eylem: s.kind, gorevId: s.task_id },
  }), once, siniri, imlec);
}

interface IntakeHam extends Ham { id: string }
const INTAKE_SQL = `SELECT created_at AS zaman, ('oto:intake:' || id) AS kimlik, id FROM intake_session
  WHERE local_project_id = ? AND status = 'kaydedildi' AND ${imlecSql('created_at', "('oto:intake:' || id)")}`;

function intakeSatirlari(
  db: Db, projeId: string, once: number | undefined, siniri: number | undefined, imlec: DefterImleci | undefined,
): DefterSatiri[] {
  const oku: Okuyucu<IntakeHam> = (alt, esit, kimlik, gerek) => db.all<IntakeHam>(INTAKE_SQL, projeId, alt, esit, kimlik, gerek);
  return sinirliOku(oku, (s) => ({
    id: s.kimlik, kaynak: 'otomatik', zaman: s.zaman, baslik: null, revizyon: null,
    icerik: { tur: 'intake', oturumId: s.id },
  }), once, siniri, imlec);
}

/**
 * Durum geçişleri, görevler, yürütülen push/deploy önerileri, İş Kabul kaydı; ilk commit servis ekler.
 * `siniri`: her kaynaktan yalnız en yeni bu kadar geçerli satır (zaman, tam kimlik azalan); yoksa sınırsız.
 * `imlec`: tüm kaynaklarda `once` yerine kesin `(zaman,id)` imleci (SQL'de, sınırdan önce).
 */
export function otomatikSatirlar(
  db: Db, projeId: string, once: number | undefined, ayar: OfisYaml | null, siniri?: number, imlec?: DefterImleci,
): DefterSatiri[] {
  return [
    ...durumSatirlari(db, projeId, once, siniri, imlec),
    ...gorevSatirlari(db, projeId, once, ayar, siniri, imlec),
    ...eylemSatirlari(db, projeId, once, siniri, imlec),
    ...intakeSatirlari(db, projeId, once, siniri, imlec),
  ];
}

export function gitIlkSatiri(projeId: string, zaman: number): DefterSatiri {
  return {
    id: `oto:git_ilk:${projeId}`, kaynak: 'otomatik', zaman, baslik: null, revizyon: null, icerik: { tur: 'git_ilk' },
  };
}

/** Defter sırası: zamana göre azalan; eşitlikte kimliğe göre (kararlı sayfa). */
function oncelik(a: DefterSatiri, b: DefterSatiri): number {
  return b.zaman - a.zaman || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

export function sirala(satirlar: DefterSatiri[]): DefterSatiri[] {
  return satirlar.sort(oncelik);
}

/** Aramalı okumada kaynak başına tek SQL çağrısının en çok aday sayısı. */
export const ARAMA_PARTISI = 100;

/** Bir kaynağın okuyucusu: `once` ya da kesin imleçten sonraki en çok `siniri` geçerli satır, defter sırasıyla. */
export type KaynakOkuyucu = (once: number | undefined, siniri: number, imlec: DefterImleci | undefined) => DefterSatiri[];

/** Dört otomatik kaynağın okuyucuları (durum, görev, eylem, İş Kabul). */
export function otomatikOkuyucular(db: Db, projeId: string, ayar: OfisYaml | null): KaynakOkuyucu[] {
  return [
    (o, s, i) => durumSatirlari(db, projeId, o, s, i),
    (o, s, i) => gorevSatirlari(db, projeId, o, ayar, s, i),
    (o, s, i) => eylemSatirlari(db, projeId, o, s, i),
    (o, s, i) => intakeSatirlari(db, projeId, o, s, i),
  ];
}

interface Akis { bak(): DefterSatiri | undefined; al(): void }

/**
 * Kaynağı parti parti okur; imleç kaynağın son okunan satırından ilerler. Okuyucular eksik parti yalnız
 * kaynak bittiğinde döndürür (`sinirliOku`/`tasListele` eleneni tamamlar; görev SQL'i durumu zaten süzer).
 */
class KaynakAkisi implements Akis {
  #tampon: DefterSatiri[] = [];
  #sira = 0;
  #bitti = false;

  constructor(
    private readonly oku: KaynakOkuyucu, private readonly once: number | undefined,
    private imlec: DefterImleci | undefined,
  ) {}

  bak(): DefterSatiri | undefined {
    if (this.#sira >= this.#tampon.length && !this.#bitti) {
      this.#tampon = this.oku(this.once, ARAMA_PARTISI, this.imlec);
      this.#sira = 0;
      this.#bitti = this.#tampon.length < ARAMA_PARTISI;
      const son = this.#tampon.at(-1);
      if (son !== undefined) this.imlec = { once: son.zaman, oncekiId: son.id };
    }
    return this.#tampon[this.#sira];
  }

  al(): void {
    this.#sira += 1;
  }
}

function diziAkisi(satirlar: DefterSatiri[]): Akis {
  const sirali = sirala([...satirlar]);
  let sira = 0;
  return { bak: () => sirali[sira], al: () => { sira += 1; } };
}

/**
 * Kaynakları defter sırasıyla birleştirir; `uyar` geçen ilk `adet` satır kesinleşince durur. Bir kaynak
 * yalnız tamponu boşalınca yeniden okunur. `ekler` (ör. ilk commit) imleçle önceden süzülmüş olmalı.
 */
export function akisBirlestir(
  okuyucular: readonly KaynakOkuyucu[], once: number | undefined, imlec: DefterImleci | undefined,
  ekler: DefterSatiri[], uyar: (s: DefterSatiri) => boolean, adet: number,
): DefterSatiri[] {
  const akislar: Akis[] = [...okuyucular.map((o) => new KaynakAkisi(o, once, imlec)), diziAkisi(ekler)];
  const sonuc: DefterSatiri[] = [];
  while (sonuc.length < adet) {
    let en: { akis: Akis; satir: DefterSatiri } | undefined;
    for (const akis of akislar) {
      const satir = akis.bak();
      if (satir !== undefined && (en === undefined || oncelik(satir, en.satir) < 0)) en = { akis, satir };
    }
    if (en === undefined) break;
    en.akis.al();
    if (uyar(en.satir)) sonuc.push(en.satir);
  }
  return sonuc;
}
