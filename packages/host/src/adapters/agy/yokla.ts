// agy tokensız yoklama: `agy models` ile kurulum/oturum kontrolü (plan §6.1, §6.5; spike S3), ardından
// `-p /usage` ve `-p /credits` (ajan turu yok) ile kota pencereleri. Token harcamaz, OAuth dosyasını okumaz.
import { tmpdir } from 'node:os';
import { redact, type HesapDurumu } from '@ofis/contracts';
import type { OrtamSecenekleri } from '../../surec/ortam.js';
import { mutlakBin, type RuntimeBinleri } from '../ortak/saglayiciTipi.js';
import { surecBaslat } from '../ortak/surecGrubu.js';
import { AGY_KREDI_ARGS, AGY_KULLANIM_ARGS, agyKredisi, agyPencereleri } from './kota.js';

export const VARSAYILAN_YOKLA_ZAMAN_ASIMI_MS = 10_000;

export interface YoklaSecenekleri {
  runtime: RuntimeBinleri;
  hesapId: string;
  cwd?: string;
  ortam?: OrtamSecenekleri;
  kaynakOrtam?: NodeJS.ProcessEnv;
  zamanAsimiMs?: number;
  /** Varsayılan `['models']`; alternatif olarak `['--version']` verilebilir. */
  args?: readonly string[];
}

function surumCikar(metin: string): string | undefined {
  const es = /\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/.exec(metin);
  return es?.[1];
}

function oturumHatasiMi(metin: string): boolean {
  return /not logged in|login required|unauthenticated|unauthorized|sign in|authenticate/i.test(metin);
}

function limitHatasiMi(metin: string): boolean {
  return /rate[_ -]?limit|resource[_ -]?exhausted|quota exceeded|\b429\b/i.test(metin);
}

/** Salt-okunur alt komutu çalıştırır; başarısızsa boş satır listesi (kota bilinmiyor kalır). */
async function komutSatirlari(bin: string, sec: YoklaSecenekleri, args: readonly string[]): Promise<string[]> {
  const satirlar: string[] = [];
  const surec = surecBaslat({
    bin, args: [...args], cwd: sec.cwd ?? tmpdir(), stdin: '',
    ...(sec.ortam ? { ortam: sec.ortam } : {}),
    ...(sec.kaynakOrtam ? { kaynakOrtam: sec.kaynakOrtam } : {}),
    zamanAsimiMs: sec.zamanAsimiMs ?? VARSAYILAN_YOKLA_ZAMAN_ASIMI_MS,
    onSatir: s => satirlar.push(s),
  });
  const sonuc = await surec.bitti;
  return sonuc.kod === 0 ? satirlar : [];
}

/**
 * Tokensız agy yoklaması. `kotaYuzdesi` asla uydurulmaz (plan §1.1, §6.5); pencereler `/usage` yanıtından gelir.
 */
export async function agyYokla(sec: YoklaSecenekleri): Promise<HesapDurumu> {
  let bin: string;
  try {
    bin = mutlakBin(sec.runtime, 'agy');
  } catch {
    return { hesapId: sec.hesapId, durum: 'kurulumYok', not: 'agy ikilisi bulunamadı; kota: bilinmiyor' };
  }

  const satirlar: string[] = [];
  const surec = surecBaslat({
    bin,
    args: [...(sec.args ?? ['models'])],
    cwd: sec.cwd ?? tmpdir(),
    stdin: '',
    ...(sec.ortam ? { ortam: sec.ortam } : {}),
    ...(sec.kaynakOrtam ? { kaynakOrtam: sec.kaynakOrtam } : {}),
    zamanAsimiMs: sec.zamanAsimiMs ?? VARSAYILAN_YOKLA_ZAMAN_ASIMI_MS,
    onSatir: s => satirlar.push(s),
  });

  const sonuc = await surec.bitti;
  const birlesik = `${satirlar.join('\n')}\n${sonuc.stderrSon}`.trim();
  const surum = surumCikar(birlesik);

  if (sonuc.neden === 'baslatilamadi') {
    return {
      hesapId: sec.hesapId,
      durum: 'kurulumYok',
      not: redact(`agy başlatılamadı: ${sonuc.hata ?? 'ikili çalıştırılamadı'}; kota: bilinmiyor`),
    };
  }

  if (sonuc.neden === 'zamanAsimi') {
    return {
      hesapId: sec.hesapId,
      durum: 'bilinmiyor',
      ...(surum ? { surum } : {}),
      not: 'yoklama zaman aşımı; kota: bilinmiyor',
    };
  }

  if (sonuc.kod === 0) {
    const [kullanim, krediSatirlari] = await Promise.all([
      komutSatirlari(bin, sec, AGY_KULLANIM_ARGS), komutSatirlari(bin, sec, AGY_KREDI_ARGS),
    ]);
    const pencereler = agyPencereleri(kullanim);
    const kredi = agyKredisi(krediSatirlari);
    const modelSayisi = satirlar.filter(s => s.trim().length > 0).length;
    const ozet = modelSayisi > 0 ? `kota: bilinmiyor (${modelSayisi} satır)` : 'kota: bilinmiyor';
    return {
      hesapId: sec.hesapId,
      durum: 'hazir',
      ...(surum ? { surum } : {}),
      ...(pencereler.length === 0 ? { not: ozet } : { pencereler }),
      ...(kredi === undefined ? {} : { kredi }),
    };
  }

  if (oturumHatasiMi(birlesik)) {
    return {
      hesapId: sec.hesapId,
      durum: 'oturumYok',
      ...(surum ? { surum } : {}),
      not: 'agy oturumu yok; kota: bilinmiyor',
    };
  }

  if (limitHatasiMi(birlesik)) {
    return {
      hesapId: sec.hesapId,
      durum: 'limitli',
      ...(surum ? { surum } : {}),
      not: 'agy limitli; kota: bilinmiyor',
    };
  }

  const ozetHata = redact(sonuc.stderrSon.trim() || `çıkış kodu ${sonuc.kod ?? 'bilinmiyor'}`).slice(0, 200);
  return {
    hesapId: sec.hesapId,
    durum: 'bilinmiyor',
    ...(surum ? { surum } : {}),
    not: `yoklama başarısız (${ozetHata}); kota: bilinmiyor`,
  };
}
