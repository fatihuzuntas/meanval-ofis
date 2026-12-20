import { z } from 'zod';
import type { OfisYaml } from '@ofis/contracts';
import type { FetchSarmal } from '../ag/fetchSarmal.js';
import type { KayitModu, ModAnligi } from '../cikis/kayitModu.js';
import { gunFarki, istanbulGunu, tarihOnlyNormalize } from '../finans/tarih.js';
import { gunlukOzetParcasi, type OzetKurumu } from '../ozet/gorunum.js';
import { SABIT_ZAMAN_ASIMI_MS, TelegramIstemci } from '../telegram/istemci.js';
import type { GunlukPencere } from '../zamanlayici/gunluk.js';
import { vadeDedupeAnahtariCoz } from '../vade/uretici.js';
import type { GonderimSonucu, KanalHedefi, VadeSatiri } from './calisan.js';
import type { OutboxKaydi } from './depo.js';
import { m5BildirimSablonu } from './m5Sablonlari.js';
import { aliciOzeti } from './politika.js';

const Gun = z.string().refine((gun) => tarihOnlyNormalize(gun) === gun);
const Pencere = z.strictObject({ ilkGun: Gun, sonGun: Gun }).refine((p) => p.ilkGun <= p.sonGun);
const Vade = z.object({ vadeTarihi: Gun });
const SOHBET = /^-?[1-9]\d{0,15}$/;
const BOT = /^[0-9]+:[a-zA-Z0-9_-]+$/;

interface TelegramKanalSecenekleri {
  fetchSarmal: FetchSarmal;
  etkin: () => OfisYaml | null;
  sirOku: (ad: string) => string | null | Promise<string | null>;
  kayitModu: KayitModu;
  ozet: (pencere: GunlukPencere) => readonly OzetKurumu[] | null;
  /**
   * Kasa kaynaklı `bill_due` (kişisel ve iş kurumu) gönderim anı denetimi: abonelik etkin, fatura aktif
   * ve ödenmemiş. Verilmezse bütün `bill_due` satırları ertelenir (fail-closed, D9 telegram.ts:116).
   */
  ozelVadeIzinli?: (kimlik: string) => boolean;
  zamanAsimiMs?: number;
  saat?: () => number;
}

export function telegramKanaliOlustur(sec: TelegramKanalSecenekleri): KanalHedefi {
  return async () => {
    const ayar = sec.etkin()?.telegram;
    if (ayar?.etkin !== true || !ayar.sir || !ayar.sohbetSir) return null;
    const [bot, hamSohbet] = await Promise.all([sec.sirOku(ayar.sir), sec.sirOku(ayar.sohbetSir)]);
    const sohbet = hamSohbet?.trim();
    const token = bot?.trim();
    const guncel = sec.etkin()?.telegram;
    if (guncel?.etkin !== true || guncel.sir !== ayar.sir || guncel.sohbetSir !== ayar.sohbetSir) return null;
    if (!sohbet || !SOHBET.test(sohbet) || !Number.isSafeInteger(Number(sohbet)) || !token || !BOT.test(token)) {
      throw new Error('Telegram alıcısı veya bot sırrı kullanılamıyor');
    }

    const zamanAsimiMs = sec.zamanAsimiMs ?? SABIT_ZAMAN_ASIMI_MS;
    const istemci = new TelegramIstemci({
      fetchSarmal: sec.fetchSarmal, botToken: token, enFazla429Deneme: 0, sabitZamanAsimiMs: zamanAsimiMs,
    });
    const gonder = async (text: string, mod: ModAnligi, sinyal: AbortSignal): Promise<GonderimSonucu> => {
      if (sinyal.aborted || mod.rev !== sec.kayitModu.rev) return { durum: 'ertele' };
      const zamanAsimi = AbortSignal.timeout(zamanAsimiMs);
      const mesaj = await istemci.sendMessage({
        chatId: sohbet, text, sinyal: AbortSignal.any([sinyal, zamanAsimi]),
      }).catch((hata: unknown) => {
        if (zamanAsimi.aborted) zamanAsimi.throwIfAborted();
        throw hata;
      });
      if (!Number.isSafeInteger(mesaj?.message_id) || mesaj.message_id < 1 || String(mesaj.chat?.id) !== sohbet) {
        throw new Error('Telegram teslim makbuzu geçersiz');
      }
      return { durum: 'teslim', kanalRef: String(mesaj.message_id) };
    };
    return {
      aliciHash: aliciOzeti('telegram', sohbet),
      hizSiniriKimligi: aliciOzeti('telegram', JSON.stringify([token.split(':', 1)[0], sohbet])),
      vade: { satir: (kayit, mod) => vadeSatiri(sec, kayit, mod), gonder },
      async gonder(kayit, mod, sinyal) {
        let metin: { text: string; sonrakiImlec?: string } | null;
        if (kayit.topic === 'gunluk_ozet' && kayit.sensitivity === 'is') {
          const pencere = Pencere.safeParse(yukCoz(kayit.payload_json));
          if (!pencere.success || pencere.data.sonGun !== kayit.ref_id) return { durum: 'iptal' };
          const kurumlar = sec.ozet(pencere.data);
          if (kurumlar === null) return { durum: 'ertele' };
          metin = gunlukOzetParcasi(pencere.data, kurumlar, mod.acik ? sozlukOku(sec.kayitModu) : null, kayit.parca_imleci);
          if (metin === null && kayit.channel_ref !== null) return { durum: 'teslim', kanalRef: kayit.channel_ref };
        } else {
          const m5 = kayit.topic === 'coolify_unhealthy' || kayit.topic === 'task_done' || kayit.topic === 'approval_pending';
          if (!m5) {
            const satir = vadeSatiri(sec, kayit, mod);
            if ('durum' in satir) return satir;
            metin = satir;
          } else {
            try {
              const text = m5BildirimSablonu(kayit, yukCoz(kayit.payload_json), {
                veri: sec.etkin(), kayitModu: mod.acik, takmaAdlar: mod.acik ? sozlukOku(sec.kayitModu) : {},
              });
              metin = text === null ? null : { text };
            } catch {
              return { durum: 'ertele' };
            }
          }
        }
        if (metin === null) return { durum: 'iptal' };
        const sonuc = await gonder(metin.text, mod, sinyal);
        return sonuc.durum === 'teslim' && metin.sonrakiImlec !== undefined
          ? { ...sonuc, sonrakiImlec: metin.sonrakiImlec }
          : sonuc;
      },
    };
  };
}

function vadeSatiri(sec: TelegramKanalSecenekleri, kayit: OutboxKaydi, mod: ModAnligi): VadeSatiri {
  if (kayit.topic === 'bill_due' && (sec.ozelVadeIzinli === undefined || (mod.acik && kayit.sensitivity === 'ozel'))) {
    return { durum: 'ertele' };
  }
  try {
    const text = vadeMetni(kayit, sec.ozelVadeIzinli, (sec.saat ?? Date.now)());
    return text === null ? { durum: 'iptal' } : { text };
  } catch {
    return { durum: 'ertele' };
  }
}

function yukCoz(json: string): unknown {
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}

function sozlukOku(mod: KayitModu): ReturnType<KayitModu['takmaAdlar']> {
  try {
    return mod.takmaAdlar();
  } catch {
    return {};
  }
}

function vadeMetni(kayit: OutboxKaydi, ozelVadeIzinli: ((kimlik: string) => boolean) | undefined, simdi: number): string | null {
  if (kayit.sensitivity === 'ozel' && kayit.topic === 'bill_due') {
    return kayit.ref_id !== null && ozelVadeIzinli?.(kayit.ref_id) === true ? 'Vade hatırlatması' : null;
  }
  // İş kurumu faturası da kasadan gelir: abonelik kapatıldıysa ya da fatura ödendiyse gönderilmez.
  if (kayit.topic === 'bill_due' && (kayit.ref_id === null || ozelVadeIzinli?.(kayit.ref_id) !== true)) return null;
  if (kayit.sensitivity !== 'is' || (kayit.topic !== 'payment_due' && kayit.topic !== 'service_expiring' && kayit.topic !== 'bill_due')) {
    return null;
  }
  const baslik = kayit.topic === 'payment_due' ? 'Ödeme vadesi' : kayit.topic === 'service_expiring' ? 'Hizmet bitişi' : 'Vade hatırlatması';
  const vade = Vade.safeParse(yukCoz(kayit.payload_json));
  const tarih = vade.success ? vade.data.vadeTarihi : vadeDedupeAnahtariCoz(kayit.dedupe_key)?.vadeTarihi;
  if (tarih === undefined) return null;
  const gun = gunFarki(tarih, istanbulGunu(simdi));
  return `${baslik} · ${gun === 0 ? 'Bugün' : gun < 0 ? `${-gun} gün gecikti` : `${gun} gün kaldı`}`;
}
