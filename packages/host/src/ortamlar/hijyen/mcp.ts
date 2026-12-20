import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { basename } from 'node:path';
import { redact, type HijyenUyarisi, type McpOzet } from '@ofis/contracts';
import { LineCounter, parseDocument } from 'yaml';

type Nesne = Record<string, unknown>;
export const nesneMi = (v: unknown): v is Nesne => v !== null && typeof v === 'object' && !Array.isArray(v);

export const ENV_ADI = /^\.env/i;
const SINIR = 8 * 1024 * 1024;
const SIR_ANAHTARI = /token|secret|password|passwd|credential|authorization|cookie|api[-_]?key|access[-_]?key|private[-_]?key/i;
const SIR_BAYRAGI = /^--?[^=]*(?:token|secret|password|passwd|credential|auth|cookie|key)[^=]*(?:=(.*))?$/i;
const DEGISKEN = /^(?:\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Za-z_][A-Za-z0-9_]*)$/;
const SIR_DEGERI = /^(?:Bearer\s+\S+|sk[-_][\w-]{8,}|gh[opusr]_[\w-]{8,}|github_pat_[\w-]{8,}|AIza[\w-]{15,}|eyJ[\w.-]{15,})$/i;

export function duzSirMi(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const deger = v.trim().replace(/^Bearer\s+/i, '');
  return deger.length > 0 && !DEGISKEN.test(deger);
}

function sozlukteSirVar(v: unknown): boolean {
  return nesneMi(v) && Object.entries(v).some(([ad, deger]) => SIR_ANAHTARI.test(ad) && duzSirMi(deger));
}

function argumandaSirVar(v: unknown): boolean {
  if (!Array.isArray(v)) return false;
  return v.some((x: unknown, i) => {
    if (typeof x !== 'string') return false;
    if (SIR_DEGERI.test(x) && duzSirMi(x)) return true;
    const bayrak = SIR_BAYRAGI.exec(x);
    if (!bayrak) return false;
    const deger: unknown = bayrak[1] ?? v[i + 1];
    return typeof deger === 'string' && !deger.startsWith('--') && duzSirMi(deger);
  });
}

function urlSirliMi(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    return u.username !== '' || u.password !== '' ||
      [...u.searchParams].some(([a, d]) => SIR_ANAHTARI.test(a) && duzSirMi(d));
  } catch {
    return false;
  }
}

function sunucuSirliMi(v: Nesne): boolean {
  return sozlukteSirVar(v['env']) || sozlukteSirVar(v['headers']) || sozlukteSirVar(v['http_headers'])
    || argumandaSirVar(v['args']) || [v['url'], v['httpUrl'], v['serverUrl']].some(urlSirliMi)
    || Object.entries(v).some(([a, d]) => SIR_ANAHTARI.test(a) && !/_env_var(?:s)?$/i.test(a) && duzSirMi(d));
}

/** Komutu ya da argümanlarından biri coolify-mcp içeren kayıtların (güvenli) adları; env'e bakılmaz. */
export function coolifyMcpAdlari(tablo: unknown): string[] {
  if (!nesneMi(tablo)) return [];
  const adlar: string[] = [];
  for (const [ad, v] of Object.entries(tablo)) {
    if (!nesneMi(v)) continue;
    const parcalar = [v['command'], ...(Array.isArray(v['args']) ? v['args'] : [])];
    if (!parcalar.some(x => typeof x === 'string' && x.includes('coolify-mcp'))) continue;
    if (/^[\p{L}\p{N}][\p{L}\p{N} _.@-]{0,119}$/u.test(ad) && !SIR_DEGERI.test(ad) && redact(ad) === ad) adlar.push(ad);
  }
  return adlar;
}

export function mcpTablosunuIsle(saglayici: McpOzet['saglayici'], tablo: unknown, kayitlar: McpOzet[]): boolean {
  if (!nesneMi(tablo)) return false;
  let sir = false;
  for (const [ad, v] of Object.entries(tablo)) {
    if (!nesneMi(v)) continue;
    sir = sunucuSirliMi(v) || sir;
    if (!/^[\p{L}\p{N}][\p{L}\p{N} _.@-]{0,119}$/u.test(ad) || SIR_DEGERI.test(ad) || redact(ad) !== ad) continue;
    const uzak = [v['url'], v['httpUrl'], v['serverUrl']].some(x => typeof x === 'string');
    kayitlar.push({ saglayici, ad, tur: v['type'] === 'sse' ? 'sse' : v['type'] === 'http' || uzak ? 'http' : 'stdio' });
  }
  return sir;
}

type DosyaSonucu = { durum: 'yok' | 'okunamadi' } | { durum: 'okundu'; metin: string };

export async function mcpDosyasiOku(yol: string): Promise<DosyaSonucu> {
  try {
    if (ENV_ADI.test(basename(yol))) return { durum: 'okunamadi' };
    const gercek = await realpath(yol);
    if (gercek.split('/').some(ad => ENV_ADI.test(ad))) return { durum: 'okunamadi' };
    const fd = await open(yol, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const s = await fd.stat();
      if (!s.isFile() || s.nlink !== 1 || s.size > SINIR) return { durum: 'okunamadi' };
      const tampon = Buffer.alloc(s.size + 1);
      let okunan = 0;
      while (okunan < tampon.length) {
        const { bytesRead } = await fd.read(tampon, okunan, tampon.length - okunan, okunan);
        if (bytesRead === 0) break;
        okunan += bytesRead;
      }
      return okunan > s.size ? { durum: 'okunamadi' } : { durum: 'okundu', metin: tampon.toString('utf8', 0, okunan) };
    } finally {
      await fd.close();
    }
  } catch (hata) {
    const yok = nesneMi(hata) && hata['code'] === 'ENOENT';
    return { durum: yok ? 'yok' : 'okunamadi' };
  }
}

export function hataSatiri(hata: unknown, metin: string): number | null {
  if (!(hata instanceof Error)) return null;
  const satir = /\bline (\d+)/i.exec(hata.message)?.[1];
  if (satir !== undefined) return Number(satir);
  const konum = /\bposition (\d+)/i.exec(hata.message)?.[1];
  if (konum !== undefined) return metin.slice(0, Number(konum)).split('\n').length;
  const lineCounter = new LineCounter();
  const belge = parseDocument(metin, { schema: 'json', strict: true, prettyErrors: false, lineCounter });
  const ilk = belge.errors[0];
  return ilk === undefined ? null : lineCounter.linePos(ilk.pos[0]).line;
}

const ONERILER: Record<HijyenUyarisi['tur'], string> = {
  duz_metin_sir: 'Sırrı güvenli depoya taşı ve açıkta kalmış değeri döndür.',
  yedek: 'Yedeğin içeriğini yerelde incele ve gerekiyorsa korumalı konuma taşı.',
  izlenen_env: 'Dosyayı Git takibinden çıkar ve paylaşılmış sırları döndür.',
  izlenen_dokum: 'Dökümün Git takibini ve geçmiş erişimini incele.',
  env_yigini: 'Ortam dosyalarını gözden geçir ve yedekleri ayrı bir konuma taşı.',
  git_yok: 'Proje için bir Git deposu başlatmayı veya doğru kökü seçmeyi değerlendir.',
  egitim_belirsiz: 'Sağlayıcı hesabında eğitim ayarını doğrula ve ofis yapılandırmasına işle.',
  ayristirma: 'Gösterilen dosya ve satırdaki yapılandırma sözdizimini denetle.',
  okunamadi: 'Dosyanın okunabilirliğini ve erişim izinlerini yerelde denetle.',
  global_coolify_mcp: 'Global Coolify MCP tanımı bulundu. Meanval Ofis Coolify’ı projeye göre kendisi ekliyor; '
    + 'Ofis dışındaki Claude oturumları bu sunucuları her açılışta ayrıca başlatır. '
    + 'Proje eşlemesini doğruladıktan sonra global tanımları kaldırabilirsiniz.',
};

export function uyari(tur: HijyenUyarisi['tur'], yol: string | null = null,
  ek: Partial<Pick<HijyenUyarisi, 'satir' | 'hesapId' | 'projeId'>> = {}): HijyenUyarisi {
  const temiz = yol === null ? null : redact(yol.replace(/[\p{Cc}]/gu, '')).slice(0, 1000);
  return { tur, yol: temiz, satir: null, hesapId: null, projeId: null, oneri: ONERILER[tur], ...ek };
}
