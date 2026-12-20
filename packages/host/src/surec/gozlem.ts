// Süreç gözlemi yardımcıları (plan §5.2-5.3, §3.2 madde 6; spike S8 §7). SALT OKUR: yalnız
// `ps` ve `lsof` çalıştırır, hiçbir sürece sinyal göndermez. Ham komut satırı tutulmaz.
import { execFile } from 'node:child_process';

export interface KomutCiktisi {
  /** Çıkış kodu (çalıştırılamadıysa -1). */
  kod: number;
  cikti: string;
}
/** Kabuksuz komut çalıştırıcı (argüman dizisi); testte enjekte edilir. */
export type KomutCalistirici = (dosya: string, argumanlar: readonly string[], cwd?: string) => Promise<KomutCiktisi>;

const AZAMI_CIKTI = 8 * 1024 * 1024;

/** Varsayılan çalıştırıcı: yerel ayardan bağımsız biçim için LC_ALL=C, dar PATH. */
export function varsayilanCalistirici(ortam?: NodeJS.ProcessEnv, zamanAsimiMs = 10_000): KomutCalistirici {
  const env = ortam ?? { LC_ALL: 'C', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
  return (dosya, argumanlar, cwd) => new Promise((coz) => {
    try {
      execFile(dosya, [...argumanlar], { env, timeout: zamanAsimiMs, maxBuffer: AZAMI_CIKTI, ...(cwd ? { cwd } : {}) },
        (hata, cikti) => {
          const kod = hata === null ? 0 : typeof hata.code === 'number' ? hata.code : -1;
          coz({ kod, cikti: String(cikti) });
        });
    } catch {
      coz({ kod: -1, cikti: '' });
    }
  });
}

/** `ps -o lstart` biçimini ("Sun Nov 22 10:00:00 2026") epoch ms'ye çevirir; çözülemezse null. */
export function lstartCoz(metin: string): number | null {
  const temiz = metin.trim().replace(/\s+/g, ' ');
  if (!/^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d{2}:\d{2}:\d{2} \d{4}$/.test(temiz)) return null;
  const ms = Date.parse(temiz);
  return Number.isNaN(ms) ? null : ms;
}

export interface SurecSatiri {
  pid: number;
  pgid: number;
  /** Başlangıç zamanı (epoch ms, saniye çözünürlüğü). */
  baslangic: number;
}

const PS_SATIRI = /^\s*(\d+)\s+(\d+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s*$/;

/** `ps -axo pid=,pgid=,lstart=` çıktısını ayrıştırır (comm/command okunmaz). */
export function psAyristir(cikti: string): SurecSatiri[] {
  const sonuc: SurecSatiri[] = [];
  for (const satir of cikti.split('\n')) {
    const e = PS_SATIRI.exec(satir);
    if (!e) continue;
    const baslangic = lstartCoz(e[3] ?? '');
    if (baslangic === null) continue;
    sonuc.push({ pid: Number(e[1]), pgid: Number(e[2]), baslangic });
  }
  return sonuc;
}

/** Tüm süreçlerin pid/pgid/başlangıç tablosu; ps çalışmazsa null (bilinmiyor). */
export async function surecTablosu(calistir: KomutCalistirici): Promise<SurecSatiri[] | null> {
  const { kod, cikti } = await calistir('/bin/ps', ['-axo', 'pid=,pgid=,lstart=']);
  if (kod !== 0) return null;
  return psAyristir(cikti);
}

/** Tek sürecin başlangıcı (epoch ms); süreç yoksa ya da okunamazsa null. */
export async function surecBaslangicMs(pid: number, calistir: KomutCalistirici): Promise<number | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const { kod, cikti } = await calistir('/bin/ps', ['-o', 'lstart=', '-p', String(pid)]);
  return kod === 0 ? lstartCoz(cikti) : null;
}

export type GrupSahipligi = 'bizim' | 'bos' | 'yabanci' | 'bilinmiyor';

/**
 * Süreç grubu hâlâ bizim başlattığımız grup mu? Lider yaşıyorsa başlangıç zamanı birebir
 * eşleşmeli; lider yoksa (pgid yeniden kullanılamaz, grup sürüyor) üyelerin hepsi liderden
 * sonra başlamış olmalı. Bu doğrulama geçmeden hiçbir sinyal gönderilmez.
 */
export function grupSahipligi(tablo: readonly SurecSatiri[] | null, pgid: number, liderBaslangic: number): GrupSahipligi {
  if (tablo === null) return 'bilinmiyor';
  const lider = tablo.find(s => s.pid === pgid);
  if (lider !== undefined) {
    return lider.pgid === pgid && lider.baslangic === liderBaslangic ? 'bizim' : 'yabanci';
  }
  const uyeler = tablo.filter(s => s.pgid === pgid);
  if (uyeler.length === 0) return 'bos';
  return uyeler.every(s => s.baslangic >= liderBaslangic) ? 'bizim' : 'yabanci';
}

/** Gruptaki pid'ler. */
export function grupUyeleri(tablo: readonly SurecSatiri[], pgid: number): number[] {
  return tablo.filter(s => s.pgid === pgid).map(s => s.pid);
}

/** `lsof -F pn` / `-F pc` çıktısından pid → dinlenen portlar ve komut adı. */
export function lsofAyristir(cikti: string): Map<number, { portlar: number[]; komut?: string }> {
  const sonuc = new Map<number, { portlar: number[]; komut?: string }>();
  let gecerli: { portlar: number[]; komut?: string } | undefined;
  for (const satir of cikti.split('\n')) {
    const tur = satir[0];
    const deger = satir.slice(1);
    if (tur === 'p') {
      const pid = Number(deger);
      if (!Number.isInteger(pid) || pid <= 0) { gecerli = undefined; continue; }
      gecerli = sonuc.get(pid) ?? { portlar: [] };
      sonuc.set(pid, gecerli);
    } else if (tur === 'c' && gecerli) {
      gecerli.komut = deger.slice(0, 100);
    } else if (tur === 'n' && gecerli) {
      const e = /:(\d{1,5})$/.exec(deger);
      const port = e ? Number(e[1]) : NaN;
      if (port > 0 && port < 65536 && !gecerli.portlar.includes(port)) gecerli.portlar.push(port);
    }
  }
  return sonuc;
}

/** Verilen pid'lerin dinlediği TCP portları (sıralı, tekil). */
export async function dinlenenPortlar(pidler: readonly number[], calistir: KomutCalistirici): Promise<number[]> {
  const gecerli = pidler.filter(p => Number.isInteger(p) && p > 0);
  if (gecerli.length === 0) return [];
  const { cikti } = await calistir('/usr/sbin/lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-p', gecerli.join(','), '-F', 'pn']);
  const portlar = new Set<number>();
  for (const k of lsofAyristir(cikti).values()) for (const p of k.portlar) portlar.add(p);
  return [...portlar].sort((a, b) => a - b);
}

/** Portu dinleyen ilk süreç (pid + yürütülebilir adı); yoksa null. */
export async function portSahibi(port: number, calistir: KomutCalistirici): Promise<{ pid: number; komut?: string } | null> {
  const { cikti } = await calistir('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-F', 'pc']);
  for (const [pid, k] of lsofAyristir(cikti)) return { pid, ...(k.komut !== undefined ? { komut: k.komut } : {}) };
  return null;
}
