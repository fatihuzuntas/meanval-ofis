// Görevler panelinin saf mantığı: olay akışından görev, adım, rapor ve çıktı kayıtları (plan §13 Görevler).
// Olaylar yalnız kimlik + durum taşır; rapor `done` olayındandır ve kayıt modunda host'tan boş gelir.
import {
  GorevSorusuSemasi, kosuOlayTuruMu, type GorevDurumu, type GorevHassasiyeti, type GorevSorusu, type KayitliOlay,
} from '@ofis/contracts';
import type { Uzlastirma } from '../../durum/uzlastirma.js';
import { alanlar, metinAlani, sayiAlani } from '../../ortak/olayAlani.js';
import { bilgiUygula, bosBilgiler, type KosuBilgileri } from './kosuBilgisi.js';

export type AdimDurumu = 'kuyrukta' | 'calisiyor' | 'bitti' | 'hata' | 'limit' | 'iptal';

export interface AdimKaydi {
  adimId: string;
  runId: string | null;
  calisanId: string;
  durum: AdimDurumu;
  ts: number;
  /** `limit` adımında hesabın sıfırlanma zamanı (epoch ms); bilinmiyorsa null. */
  limitBitis: number | null;
}

export interface CiktiKaydi {
  artifactId: string;
  runId: string;
  kind: string;
  mime: string;
  size: number | null;
}

export interface RaporKaydi {
  runId: string;
  rapor: string;
  reddedilenler: string[];
  /** Ajanın seçenekli sorusu (`done.soru`); kayıt modunda gelmez. */
  soru?: GorevSorusu;
}

export interface GorevKaydi {
  gorevId: string;
  calisanId: string;
  projeId: string | null;
  durum: GorevDurumu;
  neden: string | null;
  baslangic: number;
  son: number;
  adimlar: AdimKaydi[];
  raporlar: RaporKaydi[];
  hatalar: string[];
  ciktilar: CiktiKaydi[];
  /** `run.attribution_hit` sayısı (> 0 ise görev kartında kırmızı işaret). */
  atifSayisi: number;
  /** En son koşu; "Terminalde devam et" bunu kullanır. */
  sonRunId: string | null;
  /** Son koşu kuyruktan hiç çıkmadı (oturumu yok): "Kaldığı yerden" ve "Terminalde devam et" anlamsız. */
  sonKosuBaslamadi: boolean;
  /** Son koşunun sabit sağlayıcısı (koşu olayının `provider`'ı); olay görülmediyse null. Yanıt bu koşuya gider. */
  sonSaglayici: string | null;
  /** Kullanım (son `usage`), bağlam özeti, MCP uyarısı ve yapılacaklar (`bilgi` olayları). */
  bilgiler: KosuBilgileri;
  /** Görevin tampondaki koşu olayları (`KOSU_OLAY_TURLERI`, id sırasıyla); canlı akış (`akisSatirlari`) bunlardan kurulur. */
  akisOlaylari: KayitliOlay[];
  /** Host görüntüsündeki hassasiyet (`gorev.liste`); görüntüde yoksa null (bilinmiyor). */
  hassasiyet: GorevHassasiyeti | null;
}

const GOREV_TURLERI: Readonly<Record<string, GorevDurumu>> = {
  'gorev.olustu': 'planlaniyor',
  'gorev.basladi': 'suruyor',
  'gorev.bitti': 'bitti',
  'gorev.hata': 'hata',
  'gorev.iptal': 'iptal',
};
const ADIM_TURLERI: Readonly<Record<string, AdimDurumu>> = {
  'adim.kuyrukta': 'kuyrukta',
  'adim.basladi': 'calisiyor',
  'adim.bitti': 'bitti',
  'adim.hata': 'hata',
};
const GOREV_DURUMLARI: readonly string[] = ['planlaniyor', 'plan_bekliyor', 'suruyor', 'bitti', 'hata', 'iptal'];

export const GOREV_ETIKETLERI: Readonly<Record<GorevDurumu, string>> = {
  planlaniyor: 'Planlanıyor', plan_bekliyor: 'Plan onayı bekliyor', suruyor: 'Sürüyor',
  bitti: 'Bitti', hata: 'Hata', iptal: 'İptal',
};
export const ADIM_ETIKETLERI: Readonly<Record<AdimDurumu, string>> = {
  kuyrukta: 'Kuyrukta', calisiyor: 'Çalışıyor', bitti: 'Bitti', hata: 'Hata', limit: 'Limit bekliyor', iptal: 'İptal',
};
const GOREV_RENKLERI: Readonly<Record<GorevDurumu, string>> = {
  bitti: 'yesil', hata: 'kirmizi', iptal: 'gri', suruyor: 'sari', planlaniyor: 'gri', plan_bekliyor: 'sari',
};

/** Kart üst rozeti: süren görevin son adımı kuyrukta/limitteyse rozet adımla aynı durumu söyler (canlı 6). */
export function gorevRozeti(g: GorevKaydi): { etiket: string; renk: string } {
  const son = g.adimlar.at(-1);
  if (g.durum === 'suruyor' && (son?.durum === 'kuyrukta' || son?.durum === 'limit')) {
    return { etiket: ADIM_ETIKETLERI[son.durum], renk: son.durum === 'limit' ? 'sari' : 'gri' };
  }
  return { etiket: GOREV_ETIKETLERI[g.durum], renk: GOREV_RENKLERI[g.durum] };
}
/**
 * Görev kutusundaki çalışan rozeti (canlı 5 bulgu 6): kartla aynı kaynak (son adım durumu). Süren görevlerden biri
 * koşuyorsa "Çalışıyor", yoksa limitteyse "Limit bekliyor", yalnız kuyruktaysa "Kuyrukta"; süren görev yoksa "Boşta".
 */
export function calisanRozeti(gorevler: readonly GorevKaydi[], calisanId: string): { etiket: string; renk: string } {
  const sonlar = gorevler.filter((g) => g.durum === 'suruyor' && g.calisanId === calisanId).map((g) => g.adimlar.at(-1)?.durum);
  if (sonlar.length === 0) return { etiket: 'Boşta', renk: 'gri' };
  if (sonlar.some((d) => d !== 'kuyrukta' && d !== 'limit')) return { etiket: ADIM_ETIKETLERI.calisiyor, renk: 'sari' };
  return sonlar.includes('limit') ? { etiket: ADIM_ETIKETLERI.limit, renk: 'sari' } : { etiket: ADIM_ETIKETLERI.kuyrukta, renk: 'gri' };
}
/** Görev/koşu nedeni (`KosuNedeni` ve görev nedenleri) → kullanıcı metni; bilinmeyen anahtar gösterilmez. */
export const NEDEN_ETIKETLERI: Readonly<Record<string, string>> = {
  hata: 'Hata ile bitti', iptal: 'İptal edildi', zamanAsimi: 'Zaman aşımı', tavanAsildi: 'Görev tavanı aşıldı',
  limitli: 'Hesap limitinde', interrupted: 'Yarım kaldı', denemeBitti: 'Deneme hakkı bitti',
};
/** Limit kaynaklı koşu hatası (Codex `limit`, agy `limitli`): hata kutusunda değil, adımda gösterilir. */
export const LIMIT_HATA_KODLARI: ReadonlySet<string> = new Set(['limit', 'limitli']);
const ACIK_ADIMLAR: ReadonlySet<AdimDurumu> = new Set(['kuyrukta', 'calisiyor', 'limit']);
/** Koşunun başladığını göstermeyen olaylar: yalnız bunlar görülen koşu kuyruktan çıkmamıştır. */
const BASLAMA_DISI = new Set(['adim.kuyrukta', 'adim.hata', 'gorev.iptal', 'gorev.hata']);

/** Host limitte adımı `adim.hata` + `limit_bekliyor`/`limitli` ile bildirir; görev sürer (bulgu 7). */
function adimDurumu(o: KayitliOlay, tur: AdimDurumu): AdimDurumu {
  return tur === 'hata' && (metinAlani(o, 'durum') === 'limit_bekliyor' || metinAlani(o, 'neden') === 'limitli') ? 'limit' : tur;
}

function bos(gorevId: string, calisanId: string, ts: number): GorevKaydi {
  return {
    gorevId, calisanId, projeId: null, durum: 'planlaniyor', neden: null, baslangic: ts, son: ts,
    adimlar: [], raporlar: [], hatalar: [], ciktilar: [], atifSayisi: 0, sonRunId: null, sonKosuBaslamadi: false, sonSaglayici: null,
    bilgiler: bosBilgiler(), akisOlaylari: [], hassasiyet: null,
  };
}

/**
 * Olaylar kimlik sırasıyla işlenir; en son hareket eden görev başta. Host görev görüntüsü (`gorev.liste`) varsa
 * taban odur: tampondan düşmüş görev listede kalır, görüntüden ESKİ olaylar durumu geri sarmaz
 * (ör. çöküş kurtarmasında olaysız `hata` olan görev).
 */
export function gorevKayitlari(olaylar: readonly KayitliOlay[], uz: Uzlastirma | null = null): GorevKaydi[] {
  const sirali = [...olaylar].sort((a, b) => a.id - b.id);
  const gorevler = new Map<string, GorevKaydi>();
  const kosuGorev = new Map<string, string>();
  const tabanli = new Set<string>();
  const sonOlayId = uz?.gorevSonOlayId ?? uz?.sonOlayId ?? 0;
  // Limit sıfırlanma kaynakları: koşunun `rate_limit.resetsAt`'i, yoksa hesabın son `hesap.durum.limitBitis`'i.
  const kosuHesabi = new Map<string, string>();
  const kosuSifirlanma = new Map<string, number>();
  const hesapLimiti = new Map<string, number>();
  const limitKosulari = new Set<string>();
  const hataKaynaklari = new Map<GorevKaydi, { runId: string | undefined; mesaj: string }[]>();
  const kuyrukta = new Set<string>();
  const baslayan = new Set<string>();
  const kosuSaglayici = new Map<string, string>();
  for (const t of uz?.gorevler ?? []) {
    const k = bos(t.gorevId, t.calisanId, t.ts);
    k.projeId = t.projeId;
    k.durum = t.durum;
    k.neden = t.neden;
    k.sonRunId = t.sonRunId;
    k.atifSayisi = t.atifSayisi ?? 0;
    k.hassasiyet = t.hassasiyet ?? null;
    if (t.sonRunId !== null) kosuGorev.set(t.sonRunId, t.gorevId);
    gorevler.set(t.gorevId, k);
    tabanli.add(t.gorevId);
  }

  for (const o of sirali) {
    const gorevId = metinAlani(o, 'gorevId');
    const runId = metinAlani(o, 'runId');
    const kimlik = gorevId !== undefined ? gorevId : runId !== undefined ? kosuGorev.get(runId) : undefined;
    const gorevTuru = GOREV_TURLERI[o.type];
    const ham = ADIM_TURLERI[o.type];
    const adimTuru = ham === undefined ? undefined : adimDurumu(o, ham);
    limitKaynagi(o, runId, kosuHesabi, kosuSifirlanma, hesapLimiti);
    const saglayici = metinAlani(o, 'provider');
    if (runId !== undefined && saglayici !== undefined) kosuSaglayici.set(runId, saglayici);
    if (adimTuru === 'limit' && runId !== undefined) limitKosulari.add(runId);
    if (runId !== undefined && o.type === 'adim.kuyrukta') kuyrukta.add(runId);
    else if (runId !== undefined && !BASLAMA_DISI.has(o.type)) baslayan.add(runId);

    if ((gorevTuru !== undefined || adimTuru !== undefined) && gorevId !== undefined) {
      const k = gorevler.get(gorevId) ?? bos(gorevId, metinAlani(o, 'calisanId') ?? '?', o.ts);
      gorevler.set(gorevId, k);
      const eskiOlay = tabanli.has(gorevId) && o.id <= sonOlayId;
      k.son = Math.max(k.son, o.ts);
      const proje = metinAlani(o, 'projeId');
      if (proje !== undefined && !eskiOlay) k.projeId = proje;
      if (runId !== undefined) {
        kosuGorev.set(runId, gorevId);
        if (!eskiOlay) k.sonRunId = runId;
      }
      if (gorevTuru !== undefined && eskiOlay) continue;
      if (gorevTuru !== undefined) {
        const bildirilen = metinAlani(o, 'durum');
        k.durum = bildirilen !== undefined && GOREV_DURUMLARI.includes(bildirilen) ? (bildirilen as GorevDurumu) : gorevTuru;
        k.neden = metinAlani(o, 'neden') ?? k.neden;
      } else if (adimTuru !== undefined) {
        const adimId = metinAlani(o, 'adimId') ?? runId ?? `adim-${o.id}`;
        const mevcut = k.adimlar.find((a) => a.adimId === adimId);
        if (mevcut === undefined) {
          k.adimlar.push({
            adimId, runId: runId ?? null, calisanId: metinAlani(o, 'calisanId') ?? k.calisanId, durum: adimTuru, ts: o.ts, limitBitis: null,
          });
        } else {
          mevcut.durum = adimTuru;
          mevcut.ts = o.ts;
          mevcut.limitBitis = null;
          if (runId !== undefined) mevcut.runId = runId;
        }
      }
      continue;
    }

    if (kimlik === undefined) continue;
    const k = gorevler.get(kimlik);
    if (k === undefined) continue;
    // Yalnız kimliği bilinen koşunun olayı; eşleşmeyen koşu tahminle başka karta bağlanmaz.
    if (kosuOlayTuruMu(o.type)) k.akisOlaylari.push(o);
    if (o.type === 'plan.hazir') k.son = o.ts;
    else if (o.type === 'usage' || o.type === 'bilgi' || o.type === 'tool_use') bilgiUygula(k.bilgiler, o);
    if (o.type === 'done' && runId !== undefined) {
      const rapor = metinAlani(o, 'rapor') ?? '';
      const red = alanlar(o)['reddedilenler'];
      const reddedilenler = Array.isArray(red) ? red.filter((x): x is string => typeof x === 'string') : [];
      const soru = GorevSorusuSemasi.safeParse(alanlar(o)['soru']);
      k.raporlar = [...k.raporlar.filter((r) => r.runId !== runId), { runId, rapor, reddedilenler, ...(soru.success ? { soru: soru.data } : {}) }];
      k.son = o.ts;
    } else if (o.type === 'error') {
      const mesaj = metinAlani(o, 'mesaj');
      if (mesaj !== undefined && !LIMIT_HATA_KODLARI.has(metinAlani(o, 'kod') ?? '')) {
        hataKaynaklari.set(k, [...(hataKaynaklari.get(k) ?? []), { runId, mesaj }]);
      }
    } else if (o.type === 'artifact.created' && runId !== undefined) {
      const artifactId = metinAlani(o, 'artifactId');
      if (artifactId !== undefined && !k.ciktilar.some((c) => c.artifactId === artifactId)) {
        k.ciktilar.push({
          artifactId, runId, kind: metinAlani(o, 'kind') ?? 'other', mime: metinAlani(o, 'mime') ?? '?',
          size: sayiAlani(o, 'size') ?? null,
        });
      }
    } else if (o.type === 'run.attribution_hit') {
      // Kalkan kapalı olsa da AI atfı taşıyan commit kaydı görev kartında kırmızı işaretle görünür (§7.6).
      const sayi = sayiAlani(o, 'commitSayisi');
      k.atifSayisi += sayi !== undefined && sayi > 0 ? sayi : 1;
      k.son = Math.max(k.son, o.ts);
    }
  }
  for (const k of gorevler.values()) {
    // Kuyruğa alınışı görülüp başlaması görülmeyen koşu oturumsuzdur; görülmeyen (tampondan düşen) bilinmez sayılır.
    k.sonKosuBaslamadi = k.sonRunId !== null && kuyrukta.has(k.sonRunId) && !baslayan.has(k.sonRunId);
    k.sonSaglayici = k.sonRunId === null ? null : kosuSaglayici.get(k.sonRunId) ?? null;
    // Limitte biten koşunun kapanış hatası kırmızı kutuda gösterilmez; adım "Limit bekliyor" der.
    const hatalar = (hataKaynaklari.get(k) ?? []).filter((h) => h.runId === undefined || !limitKosulari.has(h.runId));
    k.hatalar = hatalar.map((h) => h.mesaj).slice(-3);
    for (const a of k.adimlar) {
      // İptal adım olayı üretmez (host adımı DB'de `iptal` yapar): açık adım iptal görünür, limit bilgisi düşer (Y2).
      if (k.durum === 'iptal' && ACIK_ADIMLAR.has(a.durum)) a.durum = 'iptal';
      if (a.durum !== 'limit' || a.runId === null) continue;
      const hesap = kosuHesabi.get(a.runId);
      a.limitBitis = kosuSifirlanma.get(a.runId) ?? (hesap === undefined ? undefined : hesapLimiti.get(hesap)) ?? null;
    }
  }
  return [...gorevler.values()].sort((a, b) => b.son - a.son);
}

/** Koşu → hesap, koşu sıfırlanması ve hesap limit bitişini olaydan toplar. */
function limitKaynagi(o: KayitliOlay, runId: string | undefined, kosuHesabi: Map<string, string>,
  kosuSifirlanma: Map<string, number>, hesapLimiti: Map<string, number>): void {
  const hesap = metinAlani(o, 'accountId');
  if (runId !== undefined && hesap !== undefined) kosuHesabi.set(runId, hesap);
  const sifirlanma = sayiAlani(o, 'resetsAt');
  if (o.type === 'rate_limit' && runId !== undefined && metinAlani(o, 'status') === 'rejected' && sifirlanma !== undefined) {
    kosuSifirlanma.set(runId, sifirlanma);
  }
  const hesapId = metinAlani(o, 'hesapId');
  if (o.type !== 'hesap.durum' || hesapId === undefined) return;
  const bitis = sayiAlani(o, 'limitBitis');
  if (metinAlani(o, 'durum') === 'limitli' && bitis !== undefined) hesapLimiti.set(hesapId, bitis);
  else hesapLimiti.delete(hesapId);
}

export function gorevAktifMi(g: GorevKaydi): boolean {
  return g.durum === 'planlaniyor' || g.durum === 'plan_bekliyor' || g.durum === 'suruyor';
}

/** "Kaldığı yerden" yalnız hata/iptal sonrası anlamlıdır (§11.2). */
export function devamEdilebilirMi(g: GorevKaydi): boolean {
  return g.durum === 'hata' || g.durum === 'iptal';
}

/**
 * Bitmiş göreve yanıt: görev bitti/hata/iptal ve en az bir koşusu var. Başlamadan iptal edilen yanıt koşusu da
 * önceki oturumu taşır; oturumun varlığına host karar verir.
 */
export function yanitlanabilirMi(g: GorevKaydi): boolean {
  return (g.durum === 'bitti' || devamEdilebilirMi(g)) && g.sonRunId !== null;
}

/** Süren görevin son adımı çalışıyor ve koşu kimliği var: ara mesaj / yönlendirme yapılabilir. */
export function mudahaleEdilebilirMi(g: GorevKaydi): boolean {
  return g.durum === 'suruyor' && g.adimlar.at(-1)?.durum === 'calisiyor' && g.sonRunId !== null;
}

/** Ara mesaj (canlı akış girdisi) yalnız Claude koşusunda; diğerlerinde "Durdur ve yönlendir". */
export function araMesajGonderilebilirMi(g: GorevKaydi): boolean {
  return mudahaleEdilebilirMi(g) && g.sonSaglayici === 'claude';
}

/** Oturumdan sürdürme ("Kaldığı yerden", "Terminalde devam et") için son koşu başlamış olmalı. */
export function oturumdanSurdurulebilirMi(g: GorevKaydi): boolean {
  return devamEdilebilirMi(g) && g.sonRunId !== null && !g.sonKosuBaslamadi;
}

export interface RaporParcalari {
  /** Diff bloğu dışındaki metin. */
  metin: string;
  /** Raporun içindeki birleşik diff; yoksa null. */
  diff: string | null;
}

const DIFF_CIT = /```(?:diff|patch)[^\n]*\n([\s\S]*?)```/;
const DIFF_BASLIK = /^(?:diff --git |@@ .+ @@|--- a\/|\+\+\+ b\/)/m;

/** Raporda ```diff çiti ya da çıplak birleşik diff varsa ayırır; hiçbiri HTML olarak yorumlanmaz. */
export function raporuAyir(rapor: string): RaporParcalari {
  const cit = DIFF_CIT.exec(rapor);
  if (cit !== null) return { metin: rapor.replace(DIFF_CIT, '').trim(), diff: (cit[1] ?? '').replace(/\n$/, '') };
  if (DIFF_BASLIK.test(rapor)) {
    const satirlar = rapor.split('\n');
    const ilk = satirlar.findIndex((s) => DIFF_BASLIK.test(s));
    return { metin: satirlar.slice(0, ilk).join('\n').trim(), diff: satirlar.slice(ilk).join('\n') };
  }
  return { metin: rapor, diff: null };
}
