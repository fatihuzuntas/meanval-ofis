// Host kalıcı durumuyla uzlaştırma (d6 yüksek): bekleyen onay, açık eylem ve görev listesi yalnız
// sınırlı olay tamponundan türetilmez. Bağlantıda host'tan açık kayıtlar alınır, sonraki olaylar üstüne işlenir.
// `onay.liste` / `eylem.liste` / `gorev.liste` host'ta henüz sözleşmede yoksa çağrı hata döner ve ilgili liste
// `null` kalır (tampondan türetmeye düşülür). Yanıtlar tolere edici ayrıştırılır; bilinmeyen alan düşer.
import { EylemKartiYukuSemasi, GorevHassasiyetiSemasi, type GorevDurumu, type GorevHassasiyeti } from '@ofis/contracts';
import type { AcikEylem, BekleyenOnay } from '../sekmeler/canli/canliDurum.js';
import type { RpcIstemcisi } from './istemci.js';

export interface UzlasanPlanAdimi {
  calisanId: string;
  projeId?: string | null;
  saglayici?: string | null;
  yetenek?: string | null;
  ozet?: string | null;
}

export interface UzlasanGorev {
  gorevId: string;
  calisanId: string;
  projeId: string | null;
  durum: GorevDurumu;
  neden: string | null;
  ts: number;
  sonRunId: string | null;
  atifSayisi?: number;
  planOzeti?: string | null;
  planAdimlari?: readonly UzlasanPlanAdimi[];
  /** Görüntü anındaki hassasiyet; host vermediyse yok (bilinmiyor). */
  hassasiyet?: GorevHassasiyeti;
}

/** Host anlık görüntüsü; `sonOlayId`'ye kadarki olaylar bu görüntüye dahildir. Liste null → kaynak yok. */
export interface Uzlastirma {
  sonOlayId: number;
  /** Liste yanıtları tutarlı kendi olay imlecini döndürürse önceliklidir (d8 uzlastirma.ts:128). */
  onaySonOlayId?: number;
  eylemSonOlayId?: number;
  gorevSonOlayId?: number;
  onaylar: readonly BekleyenOnay[] | null;
  eylemler: readonly AcikEylem[] | null;
  gorevler: readonly UzlasanGorev[] | null;
}

const GOREV_DURUMLARI: readonly string[] = ['planlaniyor', 'plan_bekliyor', 'suruyor', 'bitti', 'hata', 'iptal'];

function nesne(d: unknown): Record<string, unknown> | null {
  return typeof d === 'object' && d !== null && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
}

function metin(d: unknown): string | null {
  return typeof d === 'string' && d.length > 0 && d.length <= 20_000 ? d : null;
}

function sayi(d: unknown): number {
  return typeof d === 'number' && Number.isFinite(d) ? d : 0;
}

function dizi(d: unknown, anahtar: string): unknown[] | null {
  if (Array.isArray(d)) return d;
  const o = nesne(d);
  const i = o?.[anahtar];
  return Array.isArray(i) ? i : null;
}

function onay(d: unknown): BekleyenOnay | null {
  const o = nesne(d);
  const onayId = metin(o?.['onayId']);
  const runId = metin(o?.['runId']);
  if (o === null || onayId === null || runId === null) return null;
  return {
    onayId, runId, gorevId: metin(o['gorevId']), tur: metin(o['tur']) ?? 'bilinmiyor', ozet: metin(o['ozet']) ?? '', ts: sayi(o['ts']), olayId: 0,
  };
}

function eylem(d: unknown): AcikEylem | null {
  const o = nesne(d);
  const eylemId = metin(o?.['eylemId']);
  const runId = metin(o?.['runId']);
  if (o === null || eylemId === null || runId === null) return null;
  const kart = EylemKartiYukuSemasi.safeParse(o['kart']);
  if (!kart.success) return null;
  return { eylemId, runId, gorevId: metin(o['gorevId']), tur: kart.data.oneri.tur, kart: kart.data, ts: sayi(o['ts']), olayId: 0 };
}

function planAdimiOku(d: unknown): UzlasanPlanAdimi | null {
  const o = nesne(d);
  const calisanId = metin(o?.['calisanId'] ?? o?.['birim']);
  if (o === null || calisanId === null) return null;
  return {
    calisanId,
    projeId: metin(o['projeId'] ?? o['proje']),
    saglayici: metin(o['saglayici'] ?? o['profilId']),
    yetenek: metin(o['yetenek']),
    ozet: metin(o['ozet'] ?? o['gorev']),
  };
}

function gorev(d: unknown): UzlasanGorev | null {
  const o = nesne(d);
  const gorevId = metin(o?.['gorevId']);
  const durum = metin(o?.['durum']);
  if (o === null || gorevId === null || durum === null || !GOREV_DURUMLARI.includes(durum)) return null;
  const plan = nesne(o['plan']);
  const hamAdimlar = Array.isArray(plan?.['adimlar']) ? plan['adimlar'] : Array.isArray(o['adimlar']) ? o['adimlar'] : null;
  const planAdimlari = hamAdimlar === null ? undefined : hamAdimlar.map(planAdimiOku).filter((x): x is UzlasanPlanAdimi => x !== null);
  const planOzeti = metin(plan?.['ozet'] ?? o['planOzeti'] ?? o['ozet']);
  const atifHam = o['atifSayisi'] ?? o['attributionHit'];
  const atifSayisi = typeof atifHam === 'number' && Number.isFinite(atifHam) && atifHam > 0
    ? atifHam
    : atifHam === true ? 1 : undefined;
  const hassasiyet = GorevHassasiyetiSemasi.safeParse(o['sensitivity']);
  return {
    gorevId, calisanId: metin(o['calisanId']) ?? '?', projeId: metin(o['projeId']), durum: durum as GorevDurumu,
    neden: metin(o['neden']), ts: sayi(o['ts'] ?? o['son']), sonRunId: metin(o['sonRunId'] ?? o['runId']),
    ...(atifSayisi === undefined ? {} : { atifSayisi }),
    ...(planOzeti === null ? {} : { planOzeti }),
    ...(planAdimlari === undefined || planAdimlari.length === 0 ? {} : { planAdimlari }),
    ...(hassasiyet.success ? { hassasiyet: hassasiyet.data } : {}),
  };
}

function liste<T>(d: unknown, anahtar: string, kalem: (x: unknown) => T | null): T[] | null {
  const x = dizi(d, anahtar);
  return x === null ? null : x.map(kalem).filter((k): k is T => k !== null);
}

function imlecOku(d: unknown): number | null {
  const o = nesne(d);
  const ham = o?.['sonOlayId'] ?? o?.['eventCursor'] ?? o?.['lastEventId'];
  return typeof ham === 'number' && Number.isSafeInteger(ham) && ham >= 0 ? ham : null;
}

async function oku<T>(
  istemci: RpcIstemcisi,
  metot: string,
  anahtar: string,
  kalem: (x: unknown) => T | null,
): Promise<{ ogeler: T[] | null; imlec: number | null }> {
  const s = await istemci.cagirDaralt(metot, {});
  if (s === null || !s.ok) return { ogeler: null, imlec: null };
  return { ogeler: liste(s.veri, anahtar, kalem), imlec: imlecOku(s.veri) };
}

/** Üç listeyi paralel yükler. `sonOlayId`: bu çağrıdan ÖNCE alınan `ofis.durum.lastEventId` (liste kendi imlecini verirse o kullanılır). */
export async function uzlastirmaYukle(istemci: RpcIstemcisi, sonOlayId: number): Promise<Uzlastirma> {
  const [onaylar, eylemler, gorevler] = await Promise.all([
    oku(istemci, 'onay.liste', 'onaylar', onay),
    oku(istemci, 'eylem.liste', 'eylemler', eylem),
    oku(istemci, 'gorev.liste', 'gorevler', gorev),
  ]);
  return {
    sonOlayId,
    ...(onaylar.imlec === null ? {} : { onaySonOlayId: onaylar.imlec }),
    ...(eylemler.imlec === null ? {} : { eylemSonOlayId: eylemler.imlec }),
    ...(gorevler.imlec === null ? {} : { gorevSonOlayId: gorevler.imlec }),
    onaylar: onaylar.ogeler,
    eylemler: eylemler.ogeler,
    gorevler: gorevler.ogeler,
  };
}
