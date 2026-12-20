// `bildirim.politikaKabul` (plan §21.2, §25.2; lead kararı a): somut alıcı + sabit olay türleri
// kartı. `onizle` kartın verisini verir; `kabul` gösterilen blok özeti hâlâ etkinse kullanıcı
// kaynaklı `notification.policy_accepted` olayını yazar. Alıcı yalnız Keychain referansından okunur;
// karta gerçek sohbet kimliği değil son haneleri gider. Kart özeti (D7 politika.ts:62) blok özeti,
// kanal, alıcı özeti ve olay türlerini birlikte bağlar: kart gösterildikten sonra Keychain'deki
// alıcı değişirse eski kartla kabul reddedilir, yeni kart istenir.
import { createHash } from 'node:crypto';
import {
  BildirimPolitikaKabulParamsSemasi, type BildirimPolitikaKabulSonucu, type OfisYaml, type TelegramOlayTuru,
} from '@ofis/contracts';
import { IpcHatasi, type IpcSunucusu } from '../ipc/sunucu.js';
import type { OlayYazici } from '../olayYazici.js';
import type { OutboxKanali } from '../outbox/depo.js';
import { aliciOzeti, type OutboxPolitikasi, type PolitikaKaynagi } from '../outbox/politika.js';
import { telegramSirDurumu, type TelegramDinlemeIzi } from '../telegram/baglanti.js';

const SOHBET = /^-?[1-9]\d{0,15}$/;
/** 64 haneli özet ↔ ayraçlı kart biçimi (düz hex çıkışta sır gibi redakte edilir). */
const ayracli = (hash: string): string => hash.replace(/(.{16})(?=.)/g, '$1-');

export interface PolitikaKurulumu {
  sunucu: Pick<IpcSunucusu, 'metotKaydet'>;
  yazici: OlayYazici;
  politika: OutboxPolitikasi;
  /** Üretim politika kaynağı (onaylı yapılandırmanın kanal bloğu). */
  kaynak: PolitikaKaynagi;
  etkin: () => OfisYaml | null;
  sirOku: (ad: string) => string | null | Promise<string | null>;
  saat?: () => number;
  /** Gelen döngüsünün sağlığı; verilmezse "kapalı" sayılır. */
  telegramDinleme?: () => ReturnType<TelegramDinlemeIzi['ozet']>;
}

interface Alici {
  hash: string;
  etiket: string;
}

/** Kartta gösterilen her şeyin özeti (64 hex; çıkışta ayraçlı). */
function kartOzeti(configHash: string, kanal: OutboxKanali, alici: Alici, olaylar: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify([configHash, kanal, alici.hash, [...olaylar].sort()])).digest('hex');
}

async function aliciCoz(k: PolitikaKurulumu, kanal: OutboxKanali): Promise<Alici> {
  if (kanal === 'mac') return { hash: aliciOzeti('mac', 'yerel'), etiket: 'Bu Mac (yerel bildirim)' };
  const ad = k.etkin()?.telegram?.sohbetSir;
  const sohbet = ad === undefined ? null : (await k.sirOku(ad))?.trim() ?? null;
  if (sohbet === null || !SOHBET.test(sohbet)) {
    throw new IpcHatasi('alici_yok', 'Telegram sohbet kimliği Keychain’de yok ya da geçersiz');
  }
  return { hash: aliciOzeti('telegram', sohbet), etiket: `Telegram sohbeti ••${sohbet.slice(-4)}` };
}

export function politikaMetotlariKaydet(k: PolitikaKurulumu): void {
  const saat = k.saat ?? Date.now;
  k.sunucu.metotKaydet('bildirim.politikaKabul', async (params): Promise<BildirimPolitikaKabulSonucu> => {
    const p = BildirimPolitikaKabulParamsSemasi.safeParse(params);
    if (!p.success) throw new IpcHatasi('gecersiz_istek', 'Parametreler geçersiz');
    const etkin = k.kaynak(p.data.kanal);
    if (etkin === null) throw new IpcHatasi('politika_yok', 'Kanal etkin değil ya da yapılandırma onaysız');
    const alici = await aliciCoz(k, p.data.kanal);
    const olaylar: TelegramOlayTuru[] = [...etkin.olaylar];
    const ozet = kartOzeti(etkin.configHash, p.data.kanal, alici, olaylar);
    const sonuc = (kabul: BildirimPolitikaKabulSonucu['kabul']): BildirimPolitikaKabulSonucu => ({
      kanal: p.data.kanal, configHash: ayracli(ozet), alici: alici.etiket, olaylar,
      ucuncuTaraf: p.data.kanal === 'telegram', kabul,
    });
    if (p.data.karar === 'onizle') {
      // Telegram kartı bağlantının gerçek durumunu da taşır (sır yok / dinleme duruyor görünür olsun).
      const baglanti = p.data.kanal === 'telegram' ? {
        sir: await telegramSirDurumu(k.etkin()?.telegram, k.sirOku),
        ...(k.telegramDinleme?.() ?? { dinleme: 'kapali' as const, sonHata: null }),
      } : undefined;
      const izin = olaylar.length === 0 ? null : k.politika.izin(p.data.kanal, olaylar[0] as TelegramOlayTuru);
      const gecerli = izin !== null && izin.aliciHash === alici.hash
        && olaylar.every((o) => k.politika.izin(p.data.kanal, o) !== null);
      const kart = sonuc(gecerli ? { revizyon: izin.revizyon, kabulAni: izin.kabulAni } : null);
      return baglanti === undefined ? kart : { ...kart, baglanti };
    }
    if (p.data.configHash.replaceAll('-', '') !== ozet) {
      throw new IpcHatasi('politika_degisti', 'Yapılandırma ya da alıcı kart gösterildikten sonra değişti; kartı yenileyin');
    }
    if (!p.data.olaylar.every((o) => olaylar.includes(o))) {
      throw new IpcHatasi('politika_degisti', 'Kartta olmayan olay türü kabul edilemez');
    }
    const kabulAni = saat();
    const revizyon = k.politika.kabulEt(k.yazici, {
      channel: p.data.kanal, configHash: etkin.configHash, aliciHash: alici.hash, olaylar: p.data.olaylar, simdi: kabulAni,
    });
    return { ...sonuc({ revizyon, kabulAni }), olaylar: [...p.data.olaylar] };
  }, { roller: ['ui'] });
}
