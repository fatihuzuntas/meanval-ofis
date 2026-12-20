// main tarafı köprü: preload'dan gelen IPC'yi doğrular ve host vekiline iletir (plan §3.6, §8.4; v4 §28.4).
import { ipcMain, shell, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { HesapEkleSonucuSemasi } from '@ofis/contracts';
import {
  KANALLAR, type BaglantiDurumu, type CagriSonucu, type HostSurumDurumu, type HostYenidenBaslatSonucu, type KopruOnayi,
  type PencereDurumu, terminalBaglantiUrlDogrula,
} from '../ortak/kopru.js';
import { hesapKomutunuAc } from './hesapTerminali.js';
import type { HostSurumDenetcisi } from './hostSurumDenetimi.js';
import { VekilHatasi, type HostVekili } from './hostVekili.js';
import {
  aboneIstegiDogrula, googleGirisUrlDogrula, kopruCagrisiDogrula, terminalMetoduMu, type IzinliKaynak,
} from './kopruDogrulama.js';
import { pencereRolu, terminalPenceresiCagirabilirMi } from './pencereYetkisi.js';
import type { TerminalKanali } from './terminalKanali.js';
import { terminalUzakAdresi, uzaktanAdresiCoz, uzaktanIstegiDogrula } from './uzaktanOturum.js';
import { projeBaglantiIstegiDogrula, projeBaglantiUrlCoz } from './projeBaglanti.js';

const YETKISIZ: CagriSonucu = { ok: false, hata: { kod: 'yetkisiz', mesaj: 'Çağıran çerçeve izinli değil' } };
const YETKISIZ_ONAY: KopruOnayi = { ok: false, hata: { kod: 'yetkisiz', mesaj: 'Çağıran çerçeve izinli değil' } };

export interface KopruSecenekleri {
  vekili: HostVekili;
  izinli: IzinliKaynak;
  veri?: string;
  /** Eski host şeridi ve "Şimdi yeniden başlat" (tur 4 bulgu 1); yoksa kanallar kurulmaz. */
  hostSurum?: Pick<HostSurumDenetcisi, 'durum' | 'dinle' | 'yenidenBaslat'>;
  /** İkinci `ui` bağlantısıyla gömülü terminal RPC ve itme çerçeve kanalı (S16 §7). */
  terminalKanali?: TerminalKanali;
  /** Pencere tam ekranda mı; renderer açılışta sorar, değişimler `pencereDurumu` ile itilir. */
  tamEkran?: () => boolean;
  /** Pencerenin webContents'i; yalnız onun ana çerçevesi çağırabilir. */
  hedef: () => WebContents | null;
  /** Ayrık terminal penceresi; yalnız terminal kanalları ve dar `cagir` listesi açık (`pencereYetkisi.ts`). */
  terminalHedef?: () => WebContents | null;
  /** Test dikişi: sistem tarayıcısında izinli URL açar; varsayılan `shell.openExternal`. */
  tarayiciAc?: (url: string) => Promise<void>;
}

/** IPC işleyicilerini kurar; dönen fonksiyon hepsini kaldırır. */
export function kopruKur({
  vekili, izinli, hedef, terminalHedef, veri, tarayiciAc, hostSurum, terminalKanali, tamEkran,
}: KopruSecenekleri): () => void {
  const disAc = tarayiciAc ?? ((url: string) => shell.openExternal(url));
  // webContents.id → (yerelId → abonelikten çık)
  const abonelikler = new Map<number, Map<string, () => void>>();
  const izlenen = new WeakSet<WebContents>();

  const rol = (olay: IpcMainInvokeEvent) => pencereRolu(olay, hedef(), terminalHedef?.() ?? null, izinli);
  /** Yalnız ana pencere (Google girişi, dış bağlantılar, host yönetimi, tam ekran). */
  const izinliMi = (olay: IpcMainInvokeEvent): boolean => rol(olay) === 'ana';
  /** Ana pencere ya da ayrık terminal penceresi. */
  const ikisindenMi = (olay: IpcMainInvokeEvent): boolean => rol(olay) !== null;

  const temizle = (wcId: number): void => {
    const harita = abonelikler.get(wcId);
    if (harita === undefined) return;
    for (const cik of harita.values()) cik();
    abonelikler.delete(wcId);
  };

  ipcMain.handle(KANALLAR.cagir, async (olay, method: unknown, params: unknown): Promise<CagriSonucu> => {
    const cagiran = rol(olay);
    if (cagiran === null) return YETKISIZ;
    const dogrulama = kopruCagrisiDogrula(method, params);
    if (!dogrulama.ok) return dogrulama;
    if (cagiran === 'terminal' && !terminalPenceresiCagirabilirMi(dogrulama.method)) return YETKISIZ;
    if (terminalMetoduMu(dogrulama.method)) {
      if (terminalKanali === undefined) {
        return { ok: false, hata: { kod: 'desteklenmiyor', mesaj: 'Terminal kanalı kapalı' } };
      }
      return terminalKanali.cagir(olay.sender, dogrulama.method, dogrulama.params);
    }
    try {
      const { result, modRev } = await vekili.cagir(dogrulama.method, dogrulama.params);
      terminalKanali?.modRevGoruldu(modRev);
      if (dogrulama.method === 'hesap.ekle') {
        const hesap = HesapEkleSonucuSemasi.safeParse(result);
        if (!hesap.success || veri === undefined) {
          throw new VekilHatasi('yanit_gecersiz', 'Hesap kaydı sonucu doğrulanamadı.', modRev);
        }
        const { komutDosyasi, ...gorunum } = hesap.data;
        await hesapKomutunuAc(veri, komutDosyasi, modRev);
        return { ok: true, result: gorunum, modRev };
      }
      return { ok: true, result, modRev };
    } catch (hata) {
      if (hata instanceof VekilHatasi) {
        if (hata.modRev !== undefined) terminalKanali?.modRevGoruldu(hata.modRev);
        return {
          ok: false,
          hata: { kod: hata.kod, mesaj: hata.message },
          ...(hata.modRev !== undefined ? { modRev: hata.modRev } : {}),
        };
      }
      return { ok: false, hata: { kod: 'ic_hata', mesaj: 'İç hata' } };
    }
  });

  ipcMain.handle(KANALLAR.abone, (olay, yerelId: unknown, afterEventId: unknown): KopruOnayi => {
    // Ayrık pencere de abone olur ama yalnız modRev alır (kayıt modu perdesi); olay içeriği dar
    // `cagir` listesinin dışındaki verileri (görevler vb.) taşır, ona gitmez.
    const cagiran = rol(olay);
    if (cagiran === null) return YETKISIZ_ONAY;
    const yalnizRev = cagiran === 'terminal';
    const dogrulama = aboneIstegiDogrula(yerelId, afterEventId);
    if (!dogrulama.ok) return dogrulama;
    const wc = olay.sender;
    const wcId = wc.id;
    if (!izlenen.has(wc)) {
      izlenen.add(wc);
      wc.once('destroyed', () => temizle(wcId));
      // Yeniden yükleme eski renderer'ın aboneliklerini bırakır.
      wc.on('did-start-navigation', (ayrinti) => {
        if (ayrinti.isMainFrame && !ayrinti.isSameDocument) temizle(wcId);
      });
    }
    let harita = abonelikler.get(wcId);
    if (harita === undefined) {
      harita = new Map<string, () => void>();
      abonelikler.set(wcId, harita);
    }
    harita.get(dogrulama.yerelId)?.();
    const cik = vekili.abone(dogrulama.afterEventId, (kayit, modRev) => {
      terminalKanali?.modRevGoruldu(modRev);
      if (!wc.isDestroyed()) wc.send(KANALLAR.olay, dogrulama.yerelId, yalnizRev ? null : kayit, modRev);
    });
    harita.set(dogrulama.yerelId, cik);
    return { ok: true };
  });

  ipcMain.handle(KANALLAR.aboneIptal, (olay, yerelId: unknown): KopruOnayi => {
    if (!ikisindenMi(olay)) return YETKISIZ_ONAY;
    if (typeof yerelId !== 'string') return { ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Kimlik geçersiz' } };
    const harita = abonelikler.get(olay.sender.id);
    harita?.get(yerelId)?.();
    harita?.delete(yerelId);
    return { ok: true };
  });

  ipcMain.handle(KANALLAR.baglantiSor, (olay): BaglantiDurumu | null => (ikisindenMi(olay) ? vekili.durum : null));

  ipcMain.handle(KANALLAR.yenidenBaglan, (olay): void => {
    if (ikisindenMi(olay)) {
      vekili.yenidenBaglan();
      terminalKanali?.yenidenBaglan();
    }
  });

  // İzinli liste: yalnız `https://accounts.google.com/` Google OAuth adresi sistem tarayıcısında açılır.
  ipcMain.handle(KANALLAR.googleGirisAc, async (olay, url: unknown): Promise<KopruOnayi> => {
    if (!izinliMi(olay)) return YETKISIZ_ONAY;
    const dogrulama = googleGirisUrlDogrula(url);
    if (!dogrulama.ok) return dogrulama;
    try {
      await disAc(dogrulama.url);
      return { ok: true };
    } catch {
      return { ok: false, hata: { kod: 'tarayici_acilamadi', mesaj: 'Sistem tarayıcısı açılamadı' } };
    }
  });

  // Proje bağlantısı: renderer adres göndermez; main host panosundan onaylı https adresini çözer (plan §5.4).
  ipcMain.handle(KANALLAR.projeBaglantiAc, async (olay, projeId: unknown, tur: unknown): Promise<KopruOnayi> => {
    if (!izinliMi(olay)) return YETKISIZ_ONAY;
    const istek = projeBaglantiIstegiDogrula(projeId, tur);
    if (!istek.ok) return istek;
    let pano: unknown;
    try {
      pano = (await vekili.cagir('proje.pano', {})).result;
    } catch (hata) {
      return { ok: false, hata: hata instanceof VekilHatasi
        ? { kod: hata.kod, mesaj: hata.message } : { kod: 'ic_hata', mesaj: 'İç hata' } };
    }
    const cozum = projeBaglantiUrlCoz(pano, istek.projeId, istek.tur);
    if (!cozum.ok) return cozum;
    try {
      await disAc(cozum.url);
      return { ok: true };
    } catch {
      return { ok: false, hata: { kod: 'tarayici_acilamadi', mesaj: 'Sistem tarayıcısı açılamadı' } };
    }
  });

  // Uzak oturum: renderer yalnız koşu kimliği gönderir; main adresi host'tan alır, claude.ai önekini yeniden doğrular.
  ipcMain.handle(KANALLAR.uzaktanAc, async (olay, kosuId: unknown): Promise<KopruOnayi> => {
    if (!izinliMi(olay)) return YETKISIZ_ONAY;
    const istek = uzaktanIstegiDogrula(kosuId);
    if (!istek.ok) return istek;
    let sonuc: unknown;
    try {
      sonuc = (await vekili.cagir('gorev.uzaktanAdres', { kosuId: istek.kosuId })).result;
    } catch (hata) {
      return { ok: false, hata: hata instanceof VekilHatasi
        ? { kod: hata.kod, mesaj: hata.message } : { kod: 'ic_hata', mesaj: 'İç hata' } };
    }
    const cozum = uzaktanAdresiCoz(sonuc);
    if (!cozum.ok) return cozum;
    try {
      await disAc(cozum.url);
      return { ok: true };
    } catch {
      return { ok: false, hata: { kod: 'tarayici_acilamadi', mesaj: 'Sistem tarayıcısı açılamadı' } };
    }
  });

  ipcMain.handle(KANALLAR.terminalUzaktanAc, async (olay, adres: unknown): Promise<KopruOnayi> => {
    if (!ikisindenMi(olay)) return YETKISIZ_ONAY;
    try {
      await disAc(terminalUzakAdresi(adres));
      return { ok: true };
    } catch {
      return { ok: false, hata: { kod: 'tarayici_acilamadi', mesaj: 'Sistem tarayıcısı açılamadı' } };
    }
  });

  // Terminaldeki bağlantı tıklaması: keyfî http(s) adresinin renderer'dan dışarı açıldığı tek yol.
  // Gezinme kilidi yerinde kalır; adres burada yeniden doğrulanır, yalnız normalleşmiş href açılır.
  ipcMain.handle(KANALLAR.terminalBaglantiAc, async (olay, url: unknown): Promise<KopruOnayi> => {
    if (!ikisindenMi(olay)) return YETKISIZ_ONAY;
    const dogrulama = terminalBaglantiUrlDogrula(url);
    if (!dogrulama.ok) return dogrulama;
    try {
      await disAc(dogrulama.url);
      return { ok: true };
    } catch {
      return { ok: false, hata: { kod: 'tarayici_acilamadi', mesaj: 'Sistem tarayıcısı açılamadı' } };
    }
  });

  const birak = vekili.durumDinle((durum) => {
    if (durum.durum === 'bagli') terminalKanali?.baglanmayaCalis();
    for (const wc of [hedef(), terminalHedef?.() ?? null]) {
      if (wc !== null && !wc.isDestroyed()) wc.send(KANALLAR.baglanti, durum);
    }
  });

  ipcMain.handle(KANALLAR.hostSurumuSor, (olay): HostSurumDurumu | null =>
    izinliMi(olay) && hostSurum !== undefined ? hostSurum.durum : null);

  ipcMain.handle(KANALLAR.hostYenidenBaslat, async (olay, zorla: unknown): Promise<HostYenidenBaslatSonucu> => {
    if (!izinliMi(olay)) return { ok: false, kod: 'yetkisiz', mesaj: 'Çağıran çerçeve izinli değil' };
    if (typeof zorla !== 'boolean') return { ok: false, kod: 'gecersiz_istek', mesaj: 'zorla boolean olmalı' };
    if (hostSurum === undefined) return { ok: false, kod: 'desteklenmiyor', mesaj: 'Host yönetimi kapalı' };
    return hostSurum.yenidenBaslat(zorla);
  });

  ipcMain.handle(KANALLAR.pencereDurumuSor, (olay): PencereDurumu | null =>
    (izinliMi(olay) ? { tamEkran: tamEkran?.() ?? false } : null));

  const surumBirak = hostSurum?.dinle((durum) => {
    const wc = hedef();
    if (wc !== null && !wc.isDestroyed()) wc.send(KANALLAR.hostSurumu, durum);
  });

  return () => {
    birak();
    surumBirak?.();
    for (const kanal of [
      KANALLAR.cagir, KANALLAR.abone, KANALLAR.aboneIptal,
      KANALLAR.baglantiSor, KANALLAR.yenidenBaglan, KANALLAR.googleGirisAc, KANALLAR.projeBaglantiAc, KANALLAR.uzaktanAc, KANALLAR.terminalUzaktanAc,
      KANALLAR.terminalBaglantiAc,
      KANALLAR.hostSurumuSor, KANALLAR.hostYenidenBaslat, KANALLAR.pencereDurumuSor,
    ]) {
      ipcMain.removeHandler(kanal);
    }
    for (const wcId of [...abonelikler.keys()]) temizle(wcId);
  };
}
