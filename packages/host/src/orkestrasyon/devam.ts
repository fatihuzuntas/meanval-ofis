// Kesinti ve devam (plan §3.2 madde 6-7, §9.2): açılışta yarım koşular `interrupted` olur, bekleyen
// onaylar `expired`; yalnız bu ofisin başlattığı, pid + başlangıç zamanıyla doğrulanan AI süreç grupları
// sonlandırılır. Devam aynı sabit profille (hesap/sağlayıcı/model) oturum kimliğinden sürer.
import { constants, existsSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { Olay } from '@ofis/contracts';
import { YARIM_DURUMLAR, type GorevDeposu, type KosuSatiri } from './depo.js';
import { kayitliGrubuSonlandir, pidKaydiOku, type GrupSonlandirmaSecenekleri } from './surecKaydi.js';

/** §9.2: limitte en çok 2 yeniden deneme → toplam 3 deneme. */
export const EN_COK_DENEME = 3;
export const DEVAM_PROMPTU = 'Kaldığın yerden devam et. Bitirince kısa bir rapor yaz: ne değişti, nasıl doğrulandı, açık kalanlar.';
export const RESUME_KOMUT_DOSYASI = 'resume.command';
/**
 * Göç 011 öncesi otomatik devam işareti (`kosular/<runId>/`). Artık yazılmaz; neden `run.auto_resume`
 * sütunundadır. Sütunu bilinmeyen eski koşuda bu dosya bir kez okunup sütuna taşınır.
 */
export const OTOMATIK_DEVAM_DOSYASI = 'otomatik-devam';

/** Koşu limit sonrası tıklamasız açılmış devam mı (DB; eski koşuda işaret dosyası). */
export function otomatikDevamMi(depo: GorevDeposu, kosularDizini: string, runId: string): boolean {
  const kayitli = depo.otomatikDevam(runId);
  if (kayitli !== null) return kayitli;
  const eski = existsSync(join(kosularDizini, runId, OTOMATIK_DEVAM_DOSYASI));
  depo.otomatikDevamTasi(runId, eski);
  return eski;
}

/** Oturumda limit sonrası tıklamasız açılıp sağlayıcıyı başlatmış devam koşusu sayısı (deneme hakkı). */
export function otomatikDenemeSayisi(depo: GorevDeposu, kosularDizini: string, k: KosuSatiri): number {
  if (k.session_id === null) return 0;
  return depo.oturumunBaslayanKosulari(k.step_id, k.session_id).filter((id) => otomatikDevamMi(depo, kosularDizini, id)).length;
}

/**
 * Senkron açılış kurtarması (yeni koşu başlamadan önce): yarım koşular `interrupted`, onaylar `expired`,
 * görev `hata` (devam ettirilebilir). Kesilen koşuları döndürür.
 */
export function acilisKurtar(depo: GorevDeposu, olayYaz: (o: Olay) => void, saat: () => number): KosuSatiri[] {
  const yarim = depo.durumdakiKosular(YARIM_DURUMLAR);
  for (const k of yarim) {
    const ts = saat();
    depo.kosuBitti(k.id, { durum: 'interrupted', bitis: ts });
    const onaylar = depo.onaylariSonlandir(k.id, ts);
    const g = depo.kosuGorevi(k.id);
    if (g === undefined) continue;
    depo.adimDurumu(g.adim.id, 'interrupted');
    depo.gorevDurumu(g.gorevId, 'hata');
    if (depo.gorev(g.gorevId)?.sensitivity === 'finans') continue;
    const ortak = {
      ts, gorevId: g.gorevId, adimId: g.adim.id, runId: k.id, calisanId: g.adim.employee_id,
      ...(g.adim.project_id === null ? {} : { projeId: g.adim.project_id }),
    };
    try {
      for (const onayId of onaylar) {
        olayYaz({ type: 'onay.suresiDoldu', ts, runId: k.id, gorevId: g.gorevId, onayId, durum: 'expired' });
      }
      olayYaz({ type: 'adim.hata', ...ortak, durum: 'interrupted', neden: 'interrupted' });
      olayYaz({ type: 'gorev.hata', ...ortak, durum: 'hata', neden: 'interrupted' });
    } catch {
      // Olay yazılamasa da DB durumu doğrudur.
    }
  }
  return yarim;
}

/** Kesilen koşuların kayıtlı süreç gruplarını doğrulayıp sonlandırır; sonlandırılan runId'ler. */
export async function yetimGruplariSonlandir(
  kosularDizini: string, kosular: readonly KosuSatiri[], sec: GrupSonlandirmaSecenekleri = {},
): Promise<string[]> {
  const sonuc = await Promise.all(kosular.map(async (k) => {
    const kayit = await pidKaydiOku(kosularDizini, k.id);
    return kayit !== null && await kayitliGrubuSonlandir(kayit, sec).catch(() => false) ? k.id : null;
  }));
  return sonuc.filter((id): id is string => id !== null);
}

/** Devam edilebilir mi: oturum kimliği var ve koşu kesilmiş/limitte/hatalı. */
export function devamEdilebilir(k: KosuSatiri): boolean {
  return k.session_id !== null && ['interrupted', 'limit_bekliyor', 'hata', 'iptal'].includes(k.status);
}

function tirnak(s: string): string {
  return `'${s.replaceAll("'", String.raw`'\''`)}'`;
}

export interface HariciKomut {
  bin: string;
  args: string[];
  /** Hesap klasörü ortamı (CLAUDE_CONFIG_DIR / CODEX_HOME); varsayılan hesapta yok. */
  ortam: Record<string, string>;
}

/** Etkileşimli devam komutu (Kullanıcı Terminal'de sürdürür). Oturum kimliği biçimi denetlenir. */
export function hariciKomutKur(
  saglayici: string, bin: string, oturumId: string, homeDizini: string | undefined,
): HariciKomut | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(oturumId)) return null;
  if (saglayici === 'claude') {
    return { bin, args: ['--resume', oturumId], ortam: homeDizini === undefined ? {} : { CLAUDE_CONFIG_DIR: homeDizini } };
  }
  if (saglayici === 'codex') {
    return { bin, args: ['resume', oturumId], ortam: homeDizini === undefined ? {} : { CODEX_HOME: homeDizini } };
  }
  if (saglayici === 'agy') return { bin, args: ['--conversation', oturumId], ortam: {} };
  return null;
}

/** `kosular/<runId>/resume.command` (0700). Prompt içermez; yalnız cd + devam komutu. */
export async function resumeKomutuYaz(kosularDizini: string, k: KosuSatiri, komut: HariciKomut): Promise<string> {
  const yol = join(kosularDizini, k.id, RESUME_KOMUT_DOSYASI);
  const ortam = Object.entries(komut.ortam).map(([a, d]) => `${a}=${tirnak(d)}`);
  const govde = [
    '#!/bin/sh',
    `# Meanval Ofis: harici devam (koşu ${k.id})`,
    `cd ${tirnak(k.cwd)} || exit 1`,
    `exec ${ortam.length > 0 ? `env ${ortam.join(' ')} ` : ''}${[komut.bin, ...komut.args].map(tirnak).join(' ')}`,
    '',
  ].join('\n');
  const dosya = await open(yol, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o700);
  try {
    await dosya.writeFile(govde);
    await dosya.chmod(0o700);
  } finally {
    await dosya.close();
  }
  return yol;
}
