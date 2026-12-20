import { TERMINAL_HATA_KODLARI as K, TerminalIsVerParamsSemasi, type OfisYaml } from '@ofis/contracts';
import type { TelYuk, TerminalEkranYuku } from '@ofis/mobil-protokol';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { TerminalIsKapisi } from '../terminal/isGirisi.js';
import { konuSlug } from '../terminal/secim.js';
import type { KimlikCevirici } from './anliklar.js';
import type { MobilDepo } from './depo.js';
import type { IslemBaglami, IslemSonucu } from './gelen.js';
import { isEkleriBirak, isEkleriCoz, type IsEkDeposu } from './isEkleri.js';
import { TERMINAL_EKRAN_GONDER } from './terminalIsleri.js';

/** `is.gonder` → terminal (eski Cep iş kartı bekler). Yanıt/durdur termId'si yalnız yeni Cep'ten gelir, bayraktan bağımsız. */
export const IS_TERMINALE_GONDER = { acik: true };

type IsGonder = Extract<TelYuk, { tur: 'is.gonder' }>;
type TerminalYuku = Extract<TelYuk, { tur: 'is.gonder' | 'is.yanitla' | 'is.durdur' }>;
type EkranYuku = Extract<TelYuk, { tur: 'terminal.ekran.iste' | 'terminal.tus' | 'terminal.kapat' }>;

export interface TerminalYonlendirmeBaglami {
  etkin: () => OfisYaml | null;
  kimlik: Pick<KimlikCevirici, 'coz'>;
  kayitModu: Pick<KayitModu, 'acik' | 'rev'>;
  ekler: IsEkDeposu | null;
}

interface TerminalYonlendirmeSecenekleri extends TerminalYonlendirmeBaglami {
  kapi: TerminalIsKapisi;
  depo: Pick<MobilDepo, 'gelenYetkili'>;
  yetkili: (b: IslemBaglami) => boolean;
  saat?: () => number;
}

const belirsiz = (): IslemSonucu => ({ durum: 'belirsiz', kod: 'belirsiz' });
const tamam = (gorevId: string): IslemSonucu => ({ durum: 'tamam', gorevId });

function hataEsle(hata: unknown, yuk: TerminalYuku | EkranYuku): IslemSonucu {
  const kod = (hata as { kod?: unknown } | null)?.kod;
  switch (kod) {
    case K.kayitModu: return { durum: 'ret', kod: 'kayit_modu' };
    case K.terminalYok: return { durum: 'ret', kod: 'gorev_yok' };
    case K.hedefGecersiz:
      if (yuk.tur !== 'is.gonder') return { durum: 'ret', kod: 'surdurulemez', mesaj: 'Terminal hedefi artık kullanılamıyor.' };
      return yuk.projeId === undefined && yuk.kisiselKonu === undefined
        ? { durum: 'ret', kod: 'gm_kapali', mesaj: 'Hedef seçilemedi. Proje veya kişisel konu seçip yeniden dene.' }
        : { durum: 'ret', kod: 'proje_yok', mesaj: 'Seçilen proje veya kişisel konu kullanılamıyor.' };
    case K.onayBekliyor:
      return { durum: 'ret', kod: 'surdurulemez', mesaj: 'Terminal onay bekliyor. Onayı çöz ve yeniden dene.' };
    case K.oturumMesgul:
      return { durum: 'ret', kod: 'surdurulemez', mesaj: 'Terminal şu anda bu işi alamıyor. Oturumu kontrol edip yeniden dene.' };
    case K.hesapGecersiz:
      return { durum: 'ret', kod: 'surdurulemez', mesaj: 'Kullanılabilir Claude hesabı bulunamadı.' };
    case K.guvenReddi:
      return { durum: 'ret', kod: 'surdurulemez', mesaj: 'Terminal çalışma alanı güven denetimini geçemedi.' };
    case K.diskDolu:
      return { durum: 'ret', kod: 'surdurulemez', mesaj: 'Mac diski kritik düzeyde dolu; yeni terminal açılamıyor.' };
    case K.ptyYok: return { durum: 'ret', kod: 'desteklenmiyor' };
    default:
      return typeof kod === 'string' && kod.startsWith('ek_')
        ? { durum: 'ret', kod: 'gecersiz_yuk', mesaj: 'Fotoğraflar işe eklenemedi. Yeniden gönder.' }
        : belirsiz();
  }
}

function calisanBul(s: TerminalYonlendirmeBaglami, yuk: IsGonder) {
  if (yuk.calisanId === undefined) return undefined;
  const id = s.kimlik.coz('calisan', yuk.calisanId);
  return s.etkin()?.calisanlar?.find((c) => c.id === id);
}

export function terminalYonlendirmeKur(s: TerminalYonlendirmeSecenekleri) {
  const { kapi } = s;

  async function isle(yuk: TerminalYuku, b: IslemBaglami, hesapId?: string): Promise<IslemSonucu> {
    if (s.kayitModu.acik) return { durum: 'ret', kod: 'kayit_modu' };
    if (b.kurtarma !== undefined && (
      yuk.tur !== 'is.gonder' || b.kurtarma.yetkili || kapi.sonradanAcildi(b.kurtarma.alindi)
    )) return belirsiz();
    // Mac PIN oturumu istenmez (Kullanıcının açık kararı, 28 Kas): eşli ve kilitli Cep yeter; eski SDK is.gonder yolu da istemiyordu.
    if (yuk.tur === 'is.durdur') {
      const { ok, degisti } = await kapi.durdur(yuk.gorevId, yuk.metin, yuk.kosul);
      if (ok) return tamam(yuk.gorevId);
      return { durum: 'ret', kod: 'surdurulemez', mesaj: degisti === true ? 'Durum değişti; kesilmedi. Ekranı yenileyip yeniden bak.' : 'Terminal çalışmıyor.' };
    }
    const ekler = yuk.ekler === undefined ? { ids: undefined } : isEkleriCoz(s.ekler, yuk.ekler);
    if ('ret' in ekler) return ekler.ret;
    if (yuk.tur === 'is.yanitla') {
      return tamam((await kapi.mesaj(yuk.gorevId, yuk.metin, ekler.ids)).termId);
    }
    const p = TerminalIsVerParamsSemasi.safeParse({
      soru: yuk.metin,
      ...(yuk.projeId === undefined ? {} : { projeId: s.kimlik.coz('proje', yuk.projeId) }),
      // Telefon serbest metin yazar ("iş arama"); terminal konu adı ASCII slug'dır.
      ...(yuk.kisiselKonu === undefined ? {} : { kisiselKonu: konuSlug(yuk.kisiselKonu) }),
      ...(hesapId === undefined ? {} : { hesapId }),
      ...(ekler.ids === undefined ? {} : { ekler: ekler.ids }),
    });
    if (!p.success) return { durum: 'ret', kod: 'gecersiz_yuk' };
    // Var olan PTY'ye yazma oturum kaydı bırakmaz. Kapıdan önce kalıcı işaretle.
    s.depo.gelenYetkili(yuk.islemId);
    return tamam((await kapi.isVer(p.data)).termId);
  }

  async function yurut(yuk: TerminalYuku, b: IslemBaglami, hesapId?: string): Promise<IslemSonucu> {
    const sonuc = await isle(yuk, b, hesapId).catch((hata: unknown) => hataEsle(hata, yuk));
    if (sonuc.durum !== 'tamam' && 'ekler' in yuk) isEkleriBirak(s.ekler, yuk.ekler);
    return sonuc;
  }

  /**
   * Ekran isteği, tuş ve sonlandırma (Cep terminal ekranı): kayıt modunda ret, Mac PIN oturumu istenmez. Ekran
   * isteği tekrar edilebilir; tuş ve sonlandırma kurtarmada yinelenmez, tuş çevrimdışı birikmişse yazılmaz (bayat ekran).
   */
  async function ekran(yuk: EkranYuku, b: IslemBaglami): Promise<{ sonuc: IslemSonucu; ekran?: TerminalEkranYuku }> {
    if (!TERMINAL_EKRAN_GONDER.acik || kapi.ekran === undefined || kapi.tus === undefined || kapi.kapat === undefined) return { sonuc: { durum: 'ret', kod: 'desteklenmiyor' } };
    if (s.kayitModu.acik) return { sonuc: { durum: 'ret', kod: 'kayit_modu' } };
    if (!kapi.kayitli(yuk.gorevId)) return { sonuc: { durum: 'ret', kod: 'gorev_yok' } };
    const calismiyor: IslemSonucu = { durum: 'ret', kod: 'surdurulemez', mesaj: 'Terminal çalışmıyor.' };
    try {
      if (yuk.tur === 'terminal.kapat') {
        if (b.kurtarma !== undefined) return { sonuc: belirsiz() };
        return { sonuc: kapi.kapat(yuk.gorevId).ok ? tamam(yuk.gorevId) : calismiyor };
      }
      if (yuk.tur === 'terminal.tus') {
        if (b.kurtarma !== undefined) return { sonuc: belirsiz() };
        if (b.cevrimdisi) return { sonuc: { durum: 'ret', kod: 'surdurulemez', mesaj: 'Tuş geç ulaştı; ekranı yenileyip yeniden dene.' } };
        return { sonuc: (await kapi.tus(yuk.gorevId, yuk.tus)).ok ? tamam(yuk.gorevId) : calismiyor };
      }
      const e = await kapi.ekran(yuk.gorevId);
      if (e === undefined) return { sonuc: calismiyor };
      return {
        sonuc: tamam(yuk.gorevId),
        ekran: { tur: 'terminal.ekran', modRev: s.kayitModu.rev, termId: yuk.gorevId, ...e, zaman: (s.saat ?? Date.now)() },
      };
    } catch (hata) {
      return { sonuc: hataEsle(hata, yuk) };
    }
  }

  return {
    gonder(yuk: IsGonder, b: IslemBaglami): Promise<IslemSonucu> | undefined {
      if (!IS_TERMINALE_GONDER.acik) {
        // SDK yolu kişisel konuyu taşımaz; sessizce projesiz işe dönmesin.
        return yuk.kisiselKonu === undefined ? undefined
          : Promise.resolve({ durum: 'ret', kod: 'desteklenmiyor', mesaj: 'Kişisel konuya iş bu Mac sürümünde henüz açık değil.' });
      }
      if (yuk.kaynak !== 'elle') return undefined;
      const calisan = calisanBul(s, yuk);
      if (yuk.calisanId !== undefined && (calisan?.saglayici !== 'claude' || calisan.mcpProfili === 'finans')) return undefined;
      return yurut(yuk, b, calisan?.hesap);
    },
    kayitli(termId: string): boolean {
      return kapi.kayitli(termId);
    },
    yurut,
    ekran,
  };
}
