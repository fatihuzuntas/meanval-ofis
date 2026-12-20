#!/usr/bin/env node
// `ofis-yonetici`: terminaldeki Claude'un yönetici komutu isteği. Host'un yönetici soketine tek istek yollar,
// telefondan onay gelene dek bekler; komutun çıktısı ve çıkış koduyla döner (plan: yonetici-komutlari-plani.md §4).
import { realpathSync } from 'node:fs';
// Yerel Unix soketi, ağ değil (kural ham TCP içindir).
// eslint-disable-next-line no-restricted-imports
import { connect } from 'node:net';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SatirCozucu, satirYap } from '../ipc/cerceve.js';

const SOKET_ADI = 'yonetici.sock';
const VARSAYILAN_SURE_SN = 120;
const CIKIS_SOKET_YOK = 75;
const CIKIS_RET = 77;
const CIKIS_KULLANIM = 64;
const CIKIS_SINYAL = 130;

const BILGI =
  'Telefona yönetici onayı gönderildi; en çok ~2 dk bekleniyor. (Claude Bash aracında timeout: 600000 kullanın.)';
const KULLANIM = 'Kullanım: ofis-yonetici [--sure <sn>] [--cwd <dizin>] "<komut>"';

const RET_NEDENLERI: Readonly<Record<string, string>> = {
  reddedildi: 'Yönetici komutu telefonda reddedildi.',
  suresi_doldu: 'Onay süresi doldu; komut çalıştırılmadı.',
  kayit_modu: 'Kayıt modu açık; yönetici komutu verilemez.',
  yonetici_mesgul: 'Bekleyen başka bir yönetici isteği var; komut çalıştırılmadı.',
  yonetici_sinir: 'Yönetici istek sınırına ulaşıldı; komut çalıştırılmadı.',
  gecersiz_istek: 'İstek geçersiz bulundu; komut çalıştırılmadı.',
  asiri_buyuk: 'İstek çok büyük; komut çalıştırılmadı.',
};

export interface IstemciGirdisi {
  komut: string;
  cwd: string;
  sureSn: number;
}

export type AyristirmaSonucu = { tamam: true; girdi: IstemciGirdisi; uyari?: string } | { tamam: false; hata: string };

const SURE_HATASI = '--sure 1-900 arası tam sayı olmalı.';

/** Komut satırı: seçenekler `--sure`/`--cwd` (ayrık ya da `=` biçimli), `--` sonrası komuttur. */
export function argumanlariAyristir(argv: readonly string[], varsayilanCwd: string): AyristirmaSonucu {
  let sureSn = VARSAYILAN_SURE_SN;
  let cwd = varsayilanCwd;
  const kalan: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '--') {
      kalan.push(...argv.slice(i + 1));
      break;
    }
    const ad =
      a === '--sure' || a === '--cwd' ? a : a.startsWith('--sure=') ? '--sure' : a.startsWith('--cwd=') ? '--cwd' : null;
    if (ad === null) {
      kalan.push(a);
      continue;
    }
    const deger = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[++i];
    if (deger === undefined || deger.length === 0) return { tamam: false, hata: `${ad} için değer gerekli.` };
    if (ad === '--cwd') {
      cwd = isAbsolute(deger) ? deger : resolve(varsayilanCwd, deger);
    } else {
      if (!/^\d+$/.test(deger)) return { tamam: false, hata: SURE_HATASI };
      sureSn = Number(deger);
      if (sureSn < 1 || sureSn > 900) return { tamam: false, hata: SURE_HATASI };
    }
  }
  const komut = kalan.join(' ');
  if (komut.trim().length === 0) return { tamam: false, hata: 'Komut verilmedi.' };
  const girdi = { komut, cwd, sureSn };
  return kalan.length > 1
    ? {
        tamam: true,
        girdi,
        uyari: 'Birden çok argüman verildi; boşlukla birleştirildi. Komutu tek tırnaklı argüman olarak verin.',
      }
    : { tamam: true, girdi };
}

/** Soket yolu: açık değişken, yoksa kanca soketiyle aynı dizin (host soket dizini). */
export function soketYoluBul(env: NodeJS.ProcessEnv): string | null {
  const acik = env['OFIS_YONETICI_SOCK'];
  if (acik !== undefined && acik.length > 0) return acik;
  const kanca = env['OFIS_SOCK'];
  return kanca !== undefined && kanca.length > 0 ? join(dirname(kanca), SOKET_ADI) : null;
}

export interface IstemciOrtami {
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
  stdout: (metin: string) => void;
  stderr: (metin: string) => void;
  iptal?: AbortSignal;
}

interface HostYaniti {
  durum?: unknown;
  kod?: unknown;
  cikisKodu?: unknown;
  cikti?: unknown;
}

function cikisKodu(deger: unknown, yedek: number): number {
  return typeof deger === 'number' && Number.isInteger(deger) && deger >= 0 && deger <= 255 ? deger : yedek;
}

function yanitIsle(y: HostYaniti, o: IstemciOrtami): number {
  const cikti = typeof y.cikti === 'string' ? y.cikti : '';
  if (y.durum === 'tamam') {
    if (cikti.length > 0) o.stdout(cikti);
    return cikisKodu(y.cikisKodu, 0);
  }
  if (y.durum === 'hata') {
    if (cikti.length > 0) o.stdout(cikti);
    return cikisKodu(y.cikisKodu, 1);
  }
  const anahtar = typeof y.kod === 'string' ? y.kod : typeof y.durum === 'string' ? y.durum : '';
  o.stderr(`${RET_NEDENLERI[anahtar] ?? RET_NEDENLERI['reddedildi']}\n`);
  return CIKIS_RET;
}

/** Tek istek yollar ve süreç çıkış kodunu döndürür; `iptal` tetiklenince soketi kapatır (host isteği iptal eder). */
export async function yoneticiIstemcisi(o: IstemciOrtami): Promise<number> {
  const ayrik = argumanlariAyristir(o.argv, o.cwd);
  if (!ayrik.tamam) {
    o.stderr(`${ayrik.hata}\n${KULLANIM}\n`);
    return CIKIS_KULLANIM;
  }
  const yoktu = (): number => {
    o.stderr("Ofis host'u çalışmıyor ya da yönetici özelliği kapalı.\n");
    return CIKIS_SOKET_YOK;
  };
  const yol = soketYoluBul(o.env);
  if (yol === null) return yoktu();
  if (ayrik.uyari !== undefined) o.stderr(`${ayrik.uyari}\n`);

  const token = o.env['OFIS_KANCA_TOKEN'];
  const termId = o.env['OFIS_TERM_ID'];
  const istek = {
    komut: ayrik.girdi.komut,
    cwd: ayrik.girdi.cwd,
    sureSn: ayrik.girdi.sureSn,
    ...(token === undefined || token.length === 0 ? {} : { token }),
    ...(termId === undefined || termId.length === 0 ? {} : { termId }),
  };

  return new Promise<number>((coz) => {
    const soket = connect(yol);
    const cozucu = new SatirCozucu();
    let baglandi = false;
    let bitti = false;
    const iptalEt = (): void => bitir(CIKIS_SINYAL);
    const bitir = (kod: number): void => {
      if (bitti) return;
      bitti = true;
      o.iptal?.removeEventListener('abort', iptalEt);
      soket.destroy();
      coz(kod);
    };
    if (o.iptal?.aborted === true) {
      bitir(CIKIS_SINYAL);
      return;
    }
    o.iptal?.addEventListener('abort', iptalEt);

    soket.once('connect', () => {
      baglandi = true;
      o.stderr(`${BILGI}\n`);
      soket.write(satirYap(istek));
    });
    soket.on('data', (parca: Buffer) => {
      let satirlar: string[];
      try {
        satirlar = cozucu.ekle(parca);
      } catch {
        o.stderr('Host yanıtı çözülemedi.\n');
        bitir(1);
        return;
      }
      const ilk = satirlar[0];
      if (ilk === undefined) return;
      try {
        bitir(yanitIsle(JSON.parse(ilk) as HostYaniti, o));
      } catch {
        o.stderr('Host yanıtı çözülemedi.\n');
        bitir(1);
      }
    });
    soket.once('error', () => {
      if (!baglandi) {
        if (!bitti) bitir(yoktu());
        return;
      }
      o.stderr("Ofis host'uyla bağlantı koptu.\n");
      bitir(CIKIS_SOKET_YOK);
    });
    soket.once('close', () => {
      if (bitti) return;
      o.stderr("Ofis host'uyla bağlantı koptu.\n");
      bitir(CIKIS_SOKET_YOK);
    });
  });
}

async function anaCalistir(): Promise<void> {
  const denetci = new AbortController();
  process.once('SIGINT', () => denetci.abort());
  process.once('SIGTERM', () => denetci.abort());
  process.exitCode = await yoneticiIstemcisi({
    argv: process.argv.slice(2),
    env: process.env,
    cwd: process.cwd(),
    stdout: (m) => void process.stdout.write(m),
    stderr: (m) => void process.stderr.write(m),
    iptal: denetci.signal,
  });
}

// Yalnız doğrudan çalıştırılınca koşar (testler içe aktarır).
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await anaCalistir();
}
