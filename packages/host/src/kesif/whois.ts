// `.tr` whois sicil toplayıcısı (RDAP yok). Ayrıştırma canlı yanıt biçiminden: `Expires on.....: 2027-Aug-22.`
// (değişken nokta, İngilizce ay kısaltması, sonda nokta) İstanbul gece yarısı sayılır; kayıt şirketi
// `** Registrar:` bloğundaki `Organization Name`. `No match found` → bulunamadi; tanınmayan gövde → hata.
import type { KesifAgHataKodu } from '@ofis/contracts';
import { KesifAgHatasi } from '../ag/kesifKapisi.js';
import type { WhoisKapisi } from '../ag/whoisKapisi.js';
import { rdapKoku } from './rdapKokleri.js';
import { rfc3339Coz, type SicilGozlemi, type SicilToplayici } from './rdap.js';
import { tld } from './alanAdi.js';

const AYLAR: Readonly<Record<string, string>> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};
const BITIS = /^\s*Expires on\.*:\s*(\d{4})-([A-Za-z]{3})-(\d{2})\.?\s*$/im;
const ESLESME_YOK = /^\s*No match found\b/im;
const ALAN_BASLIGI = /^\*\* Domain Name:\s*(\S+)\s*$/im;
const KAYIT_SIRKETI_AZAMI = 160;

export type WhoisAyristirma =
  | { durum: 'tamam'; bitis: string | null; kayitSirketi: string | null }
  | { durum: 'bulunamadi' }
  | { durum: 'hata'; hata: KesifAgHataKodu };

function kayitSirketi(metin: string): string | null {
  const satirlar = metin.split(/\r?\n/);
  const bas = satirlar.findIndex((s) => /^\*\* Registrar:\s*$/i.test(s.trim()));
  if (bas === -1) return null;
  for (const s of satirlar.slice(bas + 1)) {
    if (s.startsWith('**')) break;
    const m = /^Organization Name\s*:\s*(.+)$/i.exec(s.trim());
    if (m?.[1] === undefined) continue;
    const temiz = m[1].replace(/[\p{Cc}]/gu, '').trim().slice(0, KAYIT_SIRKETI_AZAMI);
    return temiz === '' ? null : temiz;
  }
  return null;
}

/** Ham whois metnini ayrıştırır; alan başlığı istenen alandan farklıysa `gecersiz_yanit`. */
export function whoisAyristir(metin: string, alan: string): WhoisAyristirma {
  if (ESLESME_YOK.test(metin)) return { durum: 'bulunamadi' };
  const baslik = ALAN_BASLIGI.exec(metin)?.[1]?.toLowerCase().replace(/\.$/, '');
  const m = BITIS.exec(metin);
  if (baslik !== alan || m === null) return { durum: 'hata', hata: 'gecersiz_yanit' };
  const [, yil, ayHam, gun] = m;
  const ay = AYLAR[(ayHam ?? '').toLowerCase()];
  const bitis = ay === undefined ? null : rfc3339Coz(`${yil}-${ay}-${gun}T00:00:00+03:00`);
  if (bitis === null) return { durum: 'hata', hata: 'gecersiz_yanit' };
  return { durum: 'tamam', bitis, kayitSirketi: kayitSirketi(metin) };
}

export class WhoisToplayici implements SicilToplayici {
  readonly kaynak = 'whois' as const;

  constructor(private readonly kapi: Pick<WhoisKapisi, 'sorgula'>) {}

  /** Yalnız RDAP kökü olmayan `.tr`. */
  destekler(alan: string): boolean {
    return tld(alan) === 'tr' && rdapKoku('tr') === null;
  }

  async topla(alan: string, sinyal?: AbortSignal): Promise<SicilGozlemi> {
    let metin: string;
    try {
      metin = await this.kapi.sorgula(alan, sinyal);
    } catch (hata) {
      if (!(hata instanceof KesifAgHatasi)) throw hata;
      return { durum: 'hata', bitis: null, kayitSirketi: null, hata: hata.kod };
    }
    const a = whoisAyristir(metin, alan);
    if (a.durum === 'bulunamadi') return { durum: 'bulunamadi', bitis: null, kayitSirketi: null, hata: null };
    if (a.durum === 'hata') return { durum: 'hata', bitis: null, kayitSirketi: null, hata: a.hata };
    return { durum: 'tamam', bitis: a.bitis, kayitSirketi: a.kayitSirketi, hata: null };
  }
}
