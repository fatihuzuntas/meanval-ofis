// Tek bağlanma denemesi: host.token'ı, üst dizini ve soketi doğrulayıp `ui` rolüyle el sıkış (plan §3.2 madde 3).
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { connect, type Socket } from 'node:net';
import { dirname } from 'node:path';
import { ElSikismaYanitiSemasi, PROTOKOL_SURUMU } from '@ofis/contracts';
import { jsonCoz, SatirCozucu, satirYap } from './cerceve.js';

export type Deneme =
  | { tur: 'bagli'; soket: Socket; cozucu: SatirCozucu; artik: string[]; hostVersion: string; protocolVersion: number }
  /** ulasilamadi: host yok (başlatılabilir); reddedildi: host var ama kabul etmedi; surum: protokol uyuşmuyor. */
  | { tur: 'ulasilamadi' | 'reddedildi' | 'surum'; neden: string };

export interface ElSikismaSecenekleri {
  /** Testler için sahip UID geçersiz kılma; varsayılan `process.getuid?.()`. */
  beklenenUid?: number;
}

export type SoketDogrulamasi =
  | { ok: true; dizinIno: number; dizinDev: number; soketIno: number; soketDev: number }
  | { ok: false; tur: 'ulasilamadi' | 'reddedildi'; neden: string };

const TOKEN_BICIMI = /^[0-9a-f]{64}$/i;

function hataKoduMu(hata: unknown, kod: string): boolean {
  return typeof hata === 'object' && hata !== null && (hata as NodeJS.ErrnoException).code === kod;
}

/** Token göndermeden önce üst dizinin (0700) ve soketin (0600) türünü, sahibini ve izinlerini doğrular. */
export async function soketGuvenliginiDogrula(soketYolu: string, beklenenUid?: number): Promise<SoketDogrulamasi> {
  const uid = beklenenUid ?? process.getuid?.();
  const dizin = dirname(soketYolu);
  let dizinBilgi;
  try {
    dizinBilgi = await lstat(dizin);
  } catch (hata) {
    if (hataKoduMu(hata, 'ENOENT')) return { ok: false, tur: 'ulasilamadi', neden: 'host_yok' };
    return { ok: false, tur: 'reddedildi', neden: 'guvensiz_soket_dizini' };
  }
  if (
    dizinBilgi.isSymbolicLink() ||
    !dizinBilgi.isDirectory() ||
    (uid !== undefined && dizinBilgi.uid !== uid) ||
    (dizinBilgi.mode & 0o777) !== 0o700
  ) {
    return { ok: false, tur: 'reddedildi', neden: 'guvensiz_soket_dizini' };
  }

  let soketBilgi;
  try {
    soketBilgi = await lstat(soketYolu);
  } catch (hata) {
    if (hataKoduMu(hata, 'ENOENT')) return { ok: false, tur: 'ulasilamadi', neden: 'host_yok' };
    return { ok: false, tur: 'reddedildi', neden: 'guvensiz_soket' };
  }
  if (
    soketBilgi.isSymbolicLink() ||
    !soketBilgi.isSocket() ||
    (uid !== undefined && soketBilgi.uid !== uid) ||
    (soketBilgi.mode & 0o777) !== 0o600
  ) {
    return { ok: false, tur: 'reddedildi', neden: 'guvensiz_soket' };
  }

  return {
    ok: true,
    dizinIno: dizinBilgi.ino,
    dizinDev: dizinBilgi.dev,
    soketIno: soketBilgi.ino,
    soketDev: soketBilgi.dev,
  };
}

async function tokenGuvenliOku(
  tokenYolu: string,
  beklenenUid?: number,
): Promise<{ ok: true; token: string } | { ok: false; tur: 'ulasilamadi' | 'reddedildi'; neden: string }> {
  const uid = beklenenUid ?? process.getuid?.();
  let tutamac;
  try {
    tutamac = await open(tokenYolu, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (hata) {
    if (hataKoduMu(hata, 'ENOENT')) return { ok: false, tur: 'ulasilamadi', neden: 'token_yok' };
    if (hataKoduMu(hata, 'ELOOP')) return { ok: false, tur: 'reddedildi', neden: 'guvensiz_token' };
    return { ok: false, tur: 'ulasilamadi', neden: 'token_yok' };
  }
  try {
    const bilgi = await tutamac.stat();
    if (!bilgi.isFile() || (uid !== undefined && bilgi.uid !== uid) || (bilgi.mode & 0o077) !== 0) {
      return { ok: false, tur: 'reddedildi', neden: 'guvensiz_token' };
    }
    const token = (await tutamac.readFile('utf8')).trim();
    if (!TOKEN_BICIMI.test(token)) return { ok: false, tur: 'ulasilamadi', neden: 'token_bozuk' };
    return { ok: true, token };
  } finally {
    await tutamac.close();
  }
}

export async function elSikis(
  soketYolu: string,
  tokenYolu: string,
  zamanAsimiMs: number,
  sec: ElSikismaSecenekleri = {},
): Promise<Deneme> {
  const tokenSonuc = await tokenGuvenliOku(tokenYolu, sec.beklenenUid);
  if (!tokenSonuc.ok) return { tur: tokenSonuc.tur, neden: tokenSonuc.neden };

  // Token'ı göndermeden önce soket ve üst dizin sahipliğini + izinlerini doğrula.
  const ilkKontrol = await soketGuvenliginiDogrula(soketYolu, sec.beklenenUid);
  if (!ilkKontrol.ok) return { tur: ilkKontrol.tur, neden: ilkKontrol.neden };

  const elSikisma = satirYap({ protocolVersion: PROTOKOL_SURUMU, token: tokenSonuc.token, rol: 'ui' });
  if (elSikisma === null) return { tur: 'reddedildi', neden: 'el_sikisma_uretilemedi' };

  return new Promise((coz) => {
    const soket = connect(soketYolu);
    const cozucu = new SatirCozucu();
    let bitti = false;
    const bitir = (d: Deneme): void => {
      if (bitti) return;
      bitti = true;
      clearTimeout(zamanlayici);
      soket.off('data', veri);
      soket.off('error', hataOlunca);
      soket.off('close', kapaninca);
      if (d.tur !== 'bagli') soket.destroy();
      coz(d);
    };
    const zamanlayici = setTimeout(
      () => bitir({ tur: 'reddedildi', neden: 'el_sikisma_zaman_asimi' }),
      zamanAsimiMs,
    );
    const veri = (parca: Buffer): void => {
      let satirlar: string[];
      try {
        satirlar = cozucu.ekle(parca);
      } catch {
        return bitir({ tur: 'reddedildi', neden: 'asiri_buyuk' });
      }
      const [ilk, ...artik] = satirlar;
      if (ilk === undefined) return;
      const yanit = ElSikismaYanitiSemasi.safeParse(jsonCoz(ilk));
      if (!yanit.success) return bitir({ tur: 'reddedildi', neden: 'gecersiz_el_sikisma_yaniti' });
      if (!yanit.data.ok) return bitir({ tur: 'surum', neden: yanit.data.hata.mesaj });
      // Aynı parçada el sıkışmadan sonra gelen yarım satır çözücüde kalır; çözücü devredilir.
      const { hostVersion, protocolVersion } = yanit.data;
      bitir({ tur: 'bagli', soket, cozucu, artik, hostVersion, protocolVersion });
    };
    const hataOlunca = (hata: NodeJS.ErrnoException): void => {
      const ulasilamadi = hata.code === 'ENOENT' || hata.code === 'ECONNREFUSED';
      bitir({ tur: ulasilamadi ? 'ulasilamadi' : 'reddedildi', neden: ulasilamadi ? 'host_yok' : (hata.code ?? 'soket_hatasi') });
    };
    // Token yanlışsa host ayrıntı vermeden kapatır.
    const kapaninca = (): void => bitir({ tur: 'reddedildi', neden: 'el_sikisma_reddedildi' });
    soket.once('connect', () => {
      void soketGuvenliginiDogrula(soketYolu, sec.beklenenUid).then((sonra) => {
        if (bitti) return;
        if (
          !sonra.ok ||
          sonra.dizinIno !== ilkKontrol.dizinIno ||
          sonra.dizinDev !== ilkKontrol.dizinDev ||
          sonra.soketIno !== ilkKontrol.soketIno ||
          sonra.soketDev !== ilkKontrol.soketDev
        ) {
          bitir({ tur: 'reddedildi', neden: sonra.ok ? 'guvensiz_soket' : sonra.neden });
          return;
        }
        soket.write(elSikisma);
      });
    });
    soket.on('data', veri);
    soket.on('error', hataOlunca);
    soket.on('close', kapaninca);
  });
}
