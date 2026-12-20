import { z } from 'zod';
import { DurumKaynagiSemasi, EnvanterDurumuSemasi, KatkiKaydiSemasi } from './envanter.js';
import { GorevDurumuSemasi, GorevHassasiyetiSemasi } from './gorev.js';
import { EylemKartiYukuSemasi } from './kalkan.js';

const Kimlik = z.string().min(1);
const Zaman = z.int().nonnegative().nullable();

export const ProjeUzlastirmaParamsSemasi = z.strictObject({});
export const ProjeUzlastirmaSatiriSemasi = z.strictObject({
  projeId: Kimlik.nullable(),
  repoId: Kimlik.nullable(),
  ad: Kimlik,
  kurumId: Kimlik.nullable(),
  durum: EnvanterDurumuSemasi,
  durumKaynagi: DurumKaynagiSemasi,
  yer: z.enum(['masa', 'pod', 'salon', 'raf', 'kartlik', 'haric']),
  bulut: z.boolean(),
  git: z.strictObject({ gitYok: z.boolean(), sonCommit: Zaman, degisim: Zaman }).nullable(),
  sonGorev: Zaman,
  pushedAt: z.string().nullable(),
  githubArsivli: z.boolean().nullable(),
  katkilar: z.array(KatkiKaydiSemasi),
});

export const ProjeUzlastirmaSonucuSemasi = z.strictObject({
  gizli: z.boolean(),
  projeler: z.array(ProjeUzlastirmaSatiriSemasi),
});

export type ProjeUzlastirmaSatiri = z.infer<typeof ProjeUzlastirmaSatiriSemasi>;
export type ProjeUzlastirmaSonucu = z.infer<typeof ProjeUzlastirmaSonucuSemasi>;

// --- Bağlantı uzlaştırması (D7/D8): bekleyen onay, açık eylem ve görev listesi host'un kalıcı kaydından ---
// Renderer önce `ofis.durum.lastEventId`'yi alır, sonra bu listeleri; imleçten sonraki olaylar üstüne işlenir.
// Kayıt modunda `ozel`/`finans` görevlerin satırları hiç dönmez (v4 §26.2); metinler çıkışta sunum()'dan geçer.
export const UzlastirmaListeParamsSemasi = z.strictObject({});

export const OnayListeSonucuSemasi = z.strictObject({
  onaylar: z.array(z.strictObject({
    onayId: Kimlik, runId: Kimlik, gorevId: Kimlik.nullable(), tur: z.string().max(40),
    ozet: z.string().max(2000), ts: z.int().nonnegative(),
  })).max(500),
});

export const EylemListeSonucuSemasi = z.strictObject({
  eylemler: z.array(z.strictObject({
    eylemId: Kimlik, runId: Kimlik, gorevId: Kimlik, projeId: Kimlik.nullable(), kart: EylemKartiYukuSemasi,
    ts: z.int().nonnegative(),
  })).max(500),
});

/** `gorev.liste` tek görev için de çağrılabilir (görev kartı bekleme nedenini böyle tazeler; yan etkisiz okuma). */
export const GorevListeParamsSemasi = z.strictObject({ gorevId: Kimlik.max(200).optional() });

/**
 * Kuyrukta/limitte bekleyen koşunun nedeni (öneri 6): zamanlayıcının son kararından; ekran kuralı yeniden hesaplamaz.
 * `null` tür: zamanlayıcı bu koşu için henüz karar vermedi. Kayıt modunda hesap opak etikettir (gerçek kimlik çıkmaz).
 */
export const BeklemeTuruSemasi = z.enum([
  'genelDolu', 'calisanSirasi', 'limitli', 'saglayiciDolu', 'depoEylemde', 'depoYaziliyor', 'ofisDur', 'gunlukTavan',
  'tarayiciMesgul', 'kaynakKritik',
]);
export const GorevBeklemesiSemasi = z.strictObject({
  runId: Kimlik,
  tur: BeklemeTuruSemasi.nullable(),
  /** Kuyruktaki 1'den başlayan sıra; limitte bekleyen koşuda null. */
  sira: z.int().positive().nullable(),
  saglayici: z.string().min(1).max(20),
  hesap: z.string().min(1).max(80),
  hesapGizli: z.boolean(),
  limitBitis: Zaman,
  /** Engelleyen görev (aynı depoya yazan ya da çalışanın öndeki işi); kayıt modunda iş dışı görevse null. */
  engelGorevId: Kimlik.nullable(),
  sinir: z.int().positive().nullable(),
});

export const GorevListeSonucuSemasi = z.strictObject({
  gorevler: z.array(z.strictObject({
    gorevId: Kimlik, calisanId: Kimlik, projeId: Kimlik.nullable(), durum: GorevDurumuSemasi,
    neden: z.string().max(40).nullable(), ts: z.int().nonnegative(), sonRunId: Kimlik.nullable(),
    atifSayisi: z.int().nonnegative(), planOzeti: z.string().max(500).nullable(),
    bekleme: GorevBeklemesiSemasi.nullable(),
    /** Görevin güncel hassasiyeti (ekli yanıt `is` → `ozel` yükseltir); kart akışı `is` dışında içeriksiz çizer. */
    sensitivity: GorevHassasiyetiSemasi,
  })).max(500),
});

export type OnayListeSonucu = z.infer<typeof OnayListeSonucuSemasi>;
export type EylemListeSonucu = z.infer<typeof EylemListeSonucuSemasi>;
export type GorevListeSonucu = z.infer<typeof GorevListeSonucuSemasi>;
export type GorevListeParams = z.infer<typeof GorevListeParamsSemasi>;
export type BeklemeTuru = z.infer<typeof BeklemeTuruSemasi>;
export type GorevBeklemesi = z.infer<typeof GorevBeklemesiSemasi>;
