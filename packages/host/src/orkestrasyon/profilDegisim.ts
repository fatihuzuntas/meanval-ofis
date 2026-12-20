// Profil değişimi (plan Faz 2, 2.6): yanıtta ya da yönlendirmede model/effort değişince
// eski SabitProfil ezilmez; derin kopyadan yeni profil üretilir ve yetenek kapıları yeniden çalışır.
import { GOREV_HATA_KODLARI as K, redact, type Effort, type OfisYaml } from '@ofis/contracts';
import { claudeCalisanAyari } from '../adapters/claude/profil.js';
import { claudeTarayiciAyari } from '../adapters/claude/tarayici.js';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { projeCoolifyPaneli } from '../ortamlar/coolify/mcpSunucu.js';
import { SabitProfilSemasi, type SabitProfil } from './profil.js';
import { gorevTavaniCoz } from './tavan.js';
import { BLENDER_YETENEGI, blenderGerekli, kosuYeteneginiDogrula, type YetenekKosulu } from './yetenekKapisi.js';

export interface YetenekKapilari {
  db: Db;
  saat: () => number;
  veri: OfisYaml | null;
  yetenekOnKosulu?: (yetenekId: string, profil: SabitProfil) => Promise<YetenekKosulu>;
  blenderKapisi?: (profil: SabitProfil) => YetenekKosulu;
}

/**
 * servis.ts #profil'deki yetenek + Blender kapısı; p.yetenekProfili.yetenek'i yerinde doldurur, kapı kapalıysa
 * IpcHatasi(K.yetenekHazirDegil). `blenderZorunlu`: eski profil Blender'a bağlıydı, canlı YAML değişse de kapı çalışır.
 */
export async function yetenekKapilariniUygula(
  p: SabitProfil,
  yetenek: string | undefined,
  k: YetenekKapilari,
  blenderZorunlu = false,
): Promise<void> {
  if (yetenek !== undefined) {
    // Önce koşuya özgü (denenmiş) kanıt; yoksa kapı güncel yoklama kaydını bu profile bağlar.
    const ozel = kosuYeteneginiDogrula(k.db, yetenek, p, k.saat());
    const kapi = ozel === undefined ? await k.yetenekOnKosulu?.(yetenek, p) : undefined;
    const probeId = ozel ?? (kapi?.izin === true ? kapi.probeId : undefined);
    if (probeId === undefined) {
      const yol = kapi?.elleDevam ? ` Elle devam: ${kapi.elleDevam}` : '';
      const gerekce = kapi?.izin === false ? kapi.gerekce : 'bu koşu profili için yoklama kaydı yok';
      throw new IpcHatasi(K.yetenekHazirDegil, `Yetenek hazır değil: ${gerekce}.${yol}`);
    }
    p.yetenekProfili.yetenek = { id: yetenek, durum: 'hazir', izin: true, probeId };
  }
  if (blenderZorunlu || blenderGerekli(k.veri, p)) {
    const kapi = k.blenderKapisi?.(p);
    if (kapi?.izin !== true) {
      const yol = kapi?.elleDevam ? ` Elle devam: ${kapi.elleDevam}` : '';
      throw new IpcHatasi(K.yetenekHazirDegil, `Yetenek hazır değil: ${kapi?.gerekce ?? 'Blender profil kapısı bağlı değil'}.${yol}`);
    }
    p.yetenekProfili.yetenek ??= {
      id: BLENDER_YETENEGI,
      durum: 'hazir',
      izin: true,
      ...(kapi.probeId === undefined ? {} : { probeId: kapi.probeId }),
    };
  }
}

/** Profile yazılan effort sağlayıcının çalıştırdığıyla aynı: Codex'te xhigh/max → high. */
export function etkinEffort(saglayici: string, e: Effort | undefined): Effort | undefined {
  return saglayici === 'codex' && (e === 'xhigh' || e === 'max') ? 'high' : e;
}

export interface ProfilDegisimi {
  model?: string;
  effort?: Effort;
}

/** Codex/agy argüman deseni (adaptörler kesmeden sonra reddetmesin diye önceden denetlenir); Claude `[1m]` son ekini kabul eder. */
const SAGLAYICI_MODEL_DESENI = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

function modelDogrula(saglayici: string, model: string): void {
  if (redact(model) !== model) throw new IpcHatasi('gecersiz_istek', 'Model adı sır deseni taşıyor; model adını yaz');
  if (saglayici !== 'claude' && !SAGLAYICI_MODEL_DESENI.test(model)) {
    throw new IpcHatasi(K.modelYok, 'Bu sağlayıcı bu model adını kabul etmiyor');
  }
}

/** Değişiklik yoksa null; eski nesne DEĞİŞMEZ (derin kopya üstünde çalışılır). */
export async function profilDegistir(
  eski: SabitProfil,
  d: ProfilDegisimi,
  k: YetenekKapilari,
): Promise<SabitProfil | null> {
  if (d.model !== undefined) modelDogrula(eski.saglayici, d.model);
  const yeniModel = d.model ?? eski.model;
  const yeniEffort = etkinEffort(eski.saglayici, d.effort ?? eski.effort);
  if (yeniModel === eski.model && yeniEffort === eski.effort) return null;

  const yeni = structuredClone(eski);
  yeni.model = yeniModel;
  if (yeniEffort === undefined) {
    delete yeni.effort;
  } else {
    yeni.effort = yeniEffort;
  }
  yeni.tavan = gorevTavaniCoz(k.veri, yeniModel, eski.tavan.zamanAsimiDk);
  yeni.yetenekProfili.yetenek = null;

  const oncekiYetenekId = eski.yetenekProfili.yetenek?.id;
  const blender = oncekiYetenekId === BLENDER_YETENEGI;
  await yetenekKapilariniUygula(yeni, blender ? undefined : oncekiYetenekId, k, blender);

  return SabitProfilSemasi.parse(yeni);
}

/** Claude profil ayarı: çalışan kısıtları + Coolify paneli + Chrome tarayıcı eşlemesi (yalnız profile sabitlenir). */
export function claudeProfilAyari(veri: OfisYaml | null, calisanId: string, projeId: string | null): NonNullable<SabitProfil['claude']> {
  const panel = projeCoolifyPaneli(veri, projeId);
  const tarayici = claudeTarayiciAyari(veri, calisanId);
  return {
    ...claudeCalisanAyari(veri, calisanId),
    ...(panel === undefined ? {} : { coolifyPanel: panel }),
    ...(tarayici ?? {}),
  };
}
