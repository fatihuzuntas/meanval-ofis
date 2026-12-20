// Koşuya sabitlenen profil (plan §10.2 "aktif koşu başladığı andaki yapılandırmayla biter", M3 kabul 18):
// çözülmüş çalışan + model + tavan + taşıyıcı/yetenek profili. `config_hash` bunun özetidir; devam
// (resume) aynı profili kullanır — limitte ya da yapılandırma değişse de hesap/sağlayıcı değişmez.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import {
  ChromeCihaziSemasi, EffortSemasi, ErisimSemasi, TasiyiciYetenekleriSemasi, type KosuTanimi,
} from '@ofis/contracts';
import { calisanAyariniSabitle } from '../adapters/claude/profil.js';
import { hesapDizininiSabitle } from '../adapters/ortak/hesapDizini.js';
import { profilEkYollari } from '../ekler/gorevDizini.js';
import { ozelDizinHazirla } from '../yollar.js';
import { izinliKomutMetni } from './komut.js';

export const PROFIL_DOSYASI = 'profil.json';

const Metin = z.string().min(1);
export const SabitProfilSemasi = z.strictObject({
  surum: z.literal(1),
  calisanId: Metin,
  projeId: Metin.nullable(),
  kurumId: Metin.nullable(),
  saglayici: z.enum(['claude', 'codex', 'agy', 'demo']),
  hesapId: Metin,
  hostCommit: z.boolean().optional(),
  hesapDizini: Metin.nullable().optional(),
  model: Metin,
  effort: EffortSemasi.optional(),
  erisim: ErisimSemasi,
  kalkan: z.boolean(),
  cwd: Metin,
  ekDizinler: z.array(Metin),
  ekler: z.array(Metin).optional(),
  tavan: z.strictObject({
    maxTurns: z.int().positive(), maxBudgetUsd: z.number().positive().optional(), zamanAsimiDk: z.number().positive(),
  }),
  /** Claude çalışan kısıtları (ayarlar/kapaliMcp/mcpProfili), proje Coolify paneli ve Chrome tarayıcı ayarı onaylı YAML'dan. */
  claude: z.strictObject({
    ayarlar: z.enum(['varsayilan', 'yalin']).optional(), kapaliMcp: z.array(Metin).readonly().optional(),
    mcpProfili: z.enum(['blender', 'finans']).optional(),
    coolifyPanel: Metin.optional(),
    tarayici: z.enum(['serbest', 'onayli']).optional(),
    chromeCihazi: ChromeCihaziSemasi.optional(),
  }).optional(),
  /** Onaylı ofis.yaml özeti (biliniyorsa). */
  configOzeti: z.string().nullable(),
  yetenekProfili: z.strictObject({
    tasiyici: TasiyiciYetenekleriSemasi,
    yetenek: z.strictObject({ id: Metin, durum: Metin, izin: z.boolean(), probeId: Metin.optional() }).nullable(),
  }),
});
export type SabitProfil = z.infer<typeof SabitProfilSemasi>;

/** Anahtar sırasından bağımsız kanonik JSON. */
export function kanonik(deger: unknown): string {
  if (Array.isArray(deger)) return `[${deger.map(kanonik).join(',')}]`;
  if (deger !== null && typeof deger === 'object') {
    const g = deger as Record<string, unknown>;
    return `{${Object.keys(g).filter((a) => g[a] !== undefined).sort()
      .map((a) => `${JSON.stringify(a)}:${kanonik(g[a])}`).join(',')}}`;
  }
  return JSON.stringify(deger);
}

export function configHash(p: SabitProfil): string {
  return createHash('sha256').update(kanonik(p)).digest('hex');
}

export function yetenekProfiliJson(p: SabitProfil): string {
  return kanonik({ saglayici: p.saglayici, ...p.yetenekProfili });
}

/** Profilden koşu tanımı (prompt, ekTalimat ve resume çağıranda). */
export function tanimKur(
  p: SabitProfil, runId: string, prompt: string, ekTalimat: string, resumeSessionId?: string,
): KosuTanimi {
  const tanim: KosuTanimi = {
    runId, calisanId: p.calisanId, hesapId: p.hesapId, cwd: p.cwd, ekDizinler: [...p.ekDizinler],
    model: p.model, erisim: p.erisim, kalkan: p.kalkan, prompt, ekTalimat,
    ...(p.effort === undefined ? {} : { effort: p.effort }),
    ...(resumeSessionId === undefined ? {} : { resumeSessionId }),
    tavan: { ...p.tavan },
  };
  const ilkEk = p.ekler?.[0];
  if (p.ekler !== undefined && ilkEk !== undefined) {
    tanim.ekler = [...p.ekler];
    // Devam koşusundaki izinli komut tek satır kalmalı (ham dağıtım); görseller oturumda zaten var.
    const komut = p.saglayici === 'claude' && resumeSessionId !== undefined && izinliKomutMetni(prompt) !== null;
    if (!komut) tanim.prompt += `\n\nEkli görseller (mutlak yol)\n${p.ekler.map(yol => `- ${yol}`).join('\n')}`;
    if (p.saglayici === 'claude' || p.saglayici === 'agy') tanim.ekDizinler.push(dirname(ilkEk));
  }
  hesapDizininiSabitle(tanim, p.hesapDizini);
  if (p.claude !== undefined) calisanAyariniSabitle(tanim, p.claude, p.projeId);
  return tanim;
}

/**
 * Bitmiş göreve yanıt koşusunun profili: yalnız bu yanıtın görselleri listelenir (öncekiler oturumda). Yeni görsel
 * yoksa liste düşer; Claude/agy için ek dizini erişimi kalır (ajan önceki görsele yeniden bakabilir).
 */
export function yanitProfili(p: SabitProfil, ekler: readonly string[] | undefined): SabitProfil {
  if (ekler !== undefined && ekler.length > 0) return { ...p, ekler: [...ekler] };
  const ilk = p.ekler?.[0];
  if (ilk === undefined) return p;
  const dizin = dirname(ilk);
  const dizinli = (p.saglayici === 'claude' || p.saglayici === 'agy') && !p.ekDizinler.includes(dizin);
  const y: SabitProfil = { ...p, ekDizinler: dizinli ? [...p.ekDizinler, dizin] : [...p.ekDizinler] };
  delete y.ekler;
  return y;
}

/** `kosular/<runId>/profil.json` (0600, yalnız ilk yazım: sabit kalır). */
export async function profilYaz(kosularDizini: string, runId: string, p: SabitProfil): Promise<void> {
  await ozelDizinHazirla(kosularDizini);
  const dizin = join(kosularDizini, runId);
  await ozelDizinHazirla(dizin);
  const dosya = await open(
    join(dizin, PROFIL_DOSYASI), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600,
  );
  try {
    await dosya.writeFile(`${JSON.stringify(p, null, 2)}\n`);
  } finally {
    await dosya.close();
  }
}

/**
 * Profil okunurken görev ek yolları güncellenir (veri = `kosular`ın üstü): eski `<veri>/ekler/<g>` yolu yeni köke
 * çevrilir, zinciri bozuk ya da dosyası olmayan ek girdisi düşer (codex `-i` eksik dosyada patlamaz, ajana kurcalanmış
 * dizin verilmez). Tüm koşu başlangıçları buradan geçer.
 */
export async function profilOku(kosularDizini: string, runId: string): Promise<SabitProfil | null> {
  try {
    const ham: unknown = JSON.parse(await readFile(join(kosularDizini, runId, PROFIL_DOSYASI), 'utf8'));
    const p = SabitProfilSemasi.safeParse(ham);
    return p.success ? ekYollariniGuncelle(p.data, dirname(kosularDizini)) : null;
  } catch {
    return null;
  }
}

function ekYollariniGuncelle(p: SabitProfil, veri: string): SabitProfil {
  const { ekler, ekDizinler } = profilEkYollari(p.ekler, p.ekDizinler, veri);
  const y: SabitProfil = { ...p, ekDizinler };
  if (ekler !== undefined && ekler.length > 0) y.ekler = ekler;
  else delete y.ekler;
  return y;
}

/** Chrome açılacak koşu profili mi (kuyrukta hesap başına tek tarayıcılı koşu). */
export function tarayiciliProfil(p: SabitProfil): boolean {
  return p.erisim === 'tam' && p.kalkan && p.claude?.tarayici !== undefined && p.claude.chromeCihazi !== undefined;
}
