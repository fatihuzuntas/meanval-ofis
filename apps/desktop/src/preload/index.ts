// Güvenli preload köprüsü (plan §3.1, §8.4). Ham ipcRenderer dışa açılmaz; yalnız ana çerçeve
// ve izinli kaynak `window.ofis` alır. Sandbox preload'ı: Vite ile tek CJS dosya.
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { KayitliOlay, TerminalCercevesi } from '@ofis/contracts';
import {
  KANALLAR, type BaglantiDurumu, type CagriSonucu, type HostSurumDurumu, type HostYenidenBaslatSonucu, type KopruOnayi,
  type OfisKoprusu, type PencereDurumu, type TerminalPenceresiDurumu, terminalBaglantiUrlDogrula,
} from '../ortak/kopru.js';
import {
  afterEventIdGecerli,
  geriCagirmaMi,
  googleGirisUrlIzinliMi,
  metodAdiGecerli,
  modRevGecerli,
  pencereTuruOku,
  preloadCerceveIzinliMi,
  terminalKimligiGecerli,
  terminalPenceresiEylemiMi,
  yerelKimlikUretici,
} from './dogrulama.js';

interface PreloadPencere {
  readonly top?: unknown;
  readonly location?: { readonly href?: string };
}

function cerceveBilgisiOku(): { anaCerceve: boolean; url: string; argv: readonly string[] } {
  const pencere = (globalThis as { window?: PreloadPencere }).window;
  let anaCerceve = false;
  let url = '';
  if (pencere !== undefined) {
    try {
      anaCerceve = pencere.top === pencere;
      if (typeof pencere.location?.href === 'string') url = pencere.location.href;
    } catch {
      anaCerceve = false;
    }
  }
  const argv = typeof process !== 'undefined' && Array.isArray(process.argv) ? process.argv : [];
  return { anaCerceve, url, argv };
}

const cerceveBilgisi = cerceveBilgisiOku();

if (preloadCerceveIzinliMi(cerceveBilgisi)) {
  const yerelKimlik = yerelKimlikUretici('a');
  const olayDinleyicileri = new Map<string, (olay: KayitliOlay, modRev: number) => void>();
  const baglantiDinleyicileri = new Set<(durum: BaglantiDurumu) => void>();
  const surumDinleyicileri = new Set<(durum: HostSurumDurumu) => void>();
  const terminalDinleyicileri = new Set<(cerceve: TerminalCercevesi) => void>();
  const pencereDinleyicileri = new Set<(durum: PencereDurumu) => void>();
  const ayrikDinleyicileri = new Set<(durum: TerminalPenceresiDurumu) => void>();
  const secimDinleyicileri = new Set<(termId: string) => void>();

  ipcRenderer.on(KANALLAR.olay, (_olay, yerelId: unknown, kayit: unknown, modRev: unknown) => {
    if (typeof yerelId !== 'string' || !modRevGecerli(modRev)) return;
    // main yalnız şemadan geçmiş olayı ve revizyonunu iletir.
    olayDinleyicileri.get(yerelId)?.(kayit as KayitliOlay, modRev);
  });

  ipcRenderer.on(KANALLAR.terminal, (_olay, cerceve: unknown) => {
    if (typeof cerceve !== 'object' || cerceve === null) return;
    const tur = (cerceve as { tur?: unknown }).tur;
    if (tur !== 'terminal.veri' && tur !== 'terminal.durum' && tur !== 'terminal.sahne') return;
    for (const cb of [...terminalDinleyicileri]) cb(cerceve as TerminalCercevesi);
  });

  ipcRenderer.on(KANALLAR.baglanti, (_olay, durum: unknown) => {
    for (const cb of baglantiDinleyicileri) cb(durum as BaglantiDurumu);
  });

  ipcRenderer.on(KANALLAR.hostSurumu, (_olay, durum: unknown) => {
    for (const cb of surumDinleyicileri) cb(durum as HostSurumDurumu);
  });

  ipcRenderer.on(KANALLAR.pencereDurumu, (_olay, durum: unknown) => {
    const tamEkran = typeof durum === 'object' && durum !== null ? (durum as { tamEkran?: unknown }).tamEkran : undefined;
    if (typeof tamEkran !== 'boolean') return;
    for (const cb of [...pencereDinleyicileri]) cb({ tamEkran });
  });

  ipcRenderer.on(KANALLAR.terminalPenceresiDurumu, (_olay, durum: unknown) => {
    const ayrik = typeof durum === 'object' && durum !== null ? (durum as { ayrik?: unknown }).ayrik : undefined;
    if (typeof ayrik !== 'boolean') return;
    for (const cb of [...ayrikDinleyicileri]) cb({ ayrik });
  });

  ipcRenderer.on(KANALLAR.terminalSec, (_olay, termId: unknown) => {
    if (!terminalKimligiGecerli(termId)) return;
    for (const cb of [...secimDinleyicileri]) cb(termId);
  });

  const kopru: OfisKoprusu = {
    pencereTuru: pencereTuruOku(cerceveBilgisi.argv),

    platform: typeof process !== 'undefined' && typeof process.platform === 'string' ? process.platform : '',

    cagir(method, params) {
      if (!metodAdiGecerli(method)) {
        return Promise.resolve<CagriSonucu>({ ok: false, hata: { kod: 'bilinmeyen_metod', mesaj: 'Bilinmeyen metot' } });
      }
      return ipcRenderer.invoke(KANALLAR.cagir, method, params) as Promise<CagriSonucu>;
    },

    abone(afterEventId, cb) {
      if (!afterEventIdGecerli(afterEventId) || !geriCagirmaMi(cb)) throw new TypeError('abone(afterEventId, cb) geçersiz');
      const yerelId = yerelKimlik();
      olayDinleyicileri.set(yerelId, cb);
      void ipcRenderer.invoke(KANALLAR.abone, yerelId, afterEventId);
      return () => {
        if (!olayDinleyicileri.delete(yerelId)) return;
        void ipcRenderer.invoke(KANALLAR.aboneIptal, yerelId);
      };
    },

    baglanti(cb) {
      if (!geriCagirmaMi(cb)) throw new TypeError('baglanti(cb) geçersiz');
      baglantiDinleyicileri.add(cb);
      void (ipcRenderer.invoke(KANALLAR.baglantiSor) as Promise<BaglantiDurumu | null>).then((durum) => {
        if (durum !== null && baglantiDinleyicileri.has(cb)) cb(durum);
      });
      return () => {
        baglantiDinleyicileri.delete(cb);
      };
    },

    async yenidenBaglan() {
      await ipcRenderer.invoke(KANALLAR.yenidenBaglan);
    },

    googleGirisAc(url) {
      if (!googleGirisUrlIzinliMi(url)) {
        return Promise.resolve<KopruOnayi>({
          ok: false,
          hata: { kod: 'url_reddedildi', mesaj: 'Yalnız https://accounts.google.com/ adresine izin verilir' },
        });
      }
      return ipcRenderer.invoke(KANALLAR.googleGirisAc, url) as Promise<KopruOnayi>;
    },

    projeBaglantiAc(projeId, tur) {
      // Yalnız kimlik ve tür geçer; main yeniden doğrular ve adresi host'tan çözer.
      if (typeof projeId !== 'string' || typeof tur !== 'string') {
        return Promise.resolve<KopruOnayi>({ ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Proje bağlantısı isteği geçersiz' } });
      }
      return ipcRenderer.invoke(KANALLAR.projeBaglantiAc, projeId, tur) as Promise<KopruOnayi>;
    },

    terminalUzaktanAc(adres) {
      // Yalnız kısa metin adres geçer; main desenle yeniden doğrular, uymayan genel adrese düşer.
      return (typeof adres === 'string' && adres.length <= 200
        ? ipcRenderer.invoke(KANALLAR.terminalUzaktanAc, adres)
        : ipcRenderer.invoke(KANALLAR.terminalUzaktanAc)) as Promise<KopruOnayi>;
    },

    terminalBaglantiAc(url) {
      // Yalnız http(s) geçer; main aynı denetimi yineler ve normalleşmiş adresi açar.
      const dogrulama = terminalBaglantiUrlDogrula(url);
      if (!dogrulama.ok) return Promise.resolve<KopruOnayi>(dogrulama);
      return ipcRenderer.invoke(KANALLAR.terminalBaglantiAc, dogrulama.url) as Promise<KopruOnayi>;
    },

    uzaktanAc(kosuId) {
      // Yalnız koşu kimliği geçer; main adresi host'tan çözer ve claude.ai önekini yeniden doğrular.
      if (typeof kosuId !== 'string') {
        return Promise.resolve<KopruOnayi>({ ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Uzak oturum isteği geçersiz' } });
      }
      return ipcRenderer.invoke(KANALLAR.uzaktanAc, kosuId) as Promise<KopruOnayi>;
    },

    hostSurumu(cb) {
      if (!geriCagirmaMi(cb)) throw new TypeError('hostSurumu(cb) geçersiz');
      surumDinleyicileri.add(cb);
      void (ipcRenderer.invoke(KANALLAR.hostSurumuSor) as Promise<HostSurumDurumu | null>).then((durum) => {
        if (durum !== null && surumDinleyicileri.has(cb)) cb(durum);
      });
      return () => {
        surumDinleyicileri.delete(cb);
      };
    },

    hostYenidenBaslat(zorla) {
      if (typeof zorla !== 'boolean') {
        return Promise.resolve<HostYenidenBaslatSonucu>({ ok: false, kod: 'gecersiz_istek', mesaj: 'zorla boolean olmalı' });
      }
      return ipcRenderer.invoke(KANALLAR.hostYenidenBaslat, zorla) as Promise<HostYenidenBaslatSonucu>;
    },

    terminalDinle(cb) {
      if (!geriCagirmaMi(cb)) throw new TypeError('terminalDinle(cb) geçersiz');
      terminalDinleyicileri.add(cb);
      return () => {
        terminalDinleyicileri.delete(cb);
      };
    },

    pencereDurumu(cb) {
      if (!geriCagirmaMi(cb)) throw new TypeError('pencereDurumu(cb) geçersiz');
      pencereDinleyicileri.add(cb);
      void (ipcRenderer.invoke(KANALLAR.pencereDurumuSor) as Promise<PencereDurumu | null>).then((durum) => {
        if (durum !== null && typeof durum?.tamEkran === 'boolean' && pencereDinleyicileri.has(cb)) cb({ tamEkran: durum.tamEkran });
      });
      return () => {
        pencereDinleyicileri.delete(cb);
      };
    },

    terminalPenceresi(eylem, termId) {
      // Eylem ve kimlik biçimi süzülür; rol (ana/ayrık) denetimi main'de.
      if (!terminalPenceresiEylemiMi(eylem) || (termId !== undefined && !terminalKimligiGecerli(termId))) {
        return Promise.resolve<KopruOnayi>({ ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Terminal penceresi isteği geçersiz' } });
      }
      return (termId === undefined
        ? ipcRenderer.invoke(KANALLAR.terminalPenceresi, eylem)
        : ipcRenderer.invoke(KANALLAR.terminalPenceresi, eylem, termId)) as Promise<KopruOnayi>;
    },

    terminalPenceresiDurumu(cb) {
      if (!geriCagirmaMi(cb)) throw new TypeError('terminalPenceresiDurumu(cb) geçersiz');
      ayrikDinleyicileri.add(cb);
      void (ipcRenderer.invoke(KANALLAR.terminalPenceresiSor) as Promise<TerminalPenceresiDurumu | null>).then((durum) => {
        if (typeof durum?.ayrik === 'boolean' && ayrikDinleyicileri.has(cb)) cb({ ayrik: durum.ayrik });
      });
      return () => {
        ayrikDinleyicileri.delete(cb);
      };
    },

    terminalSecDinle(cb) {
      if (!geriCagirmaMi(cb)) throw new TypeError('terminalSecDinle(cb) geçersiz');
      secimDinleyicileri.add(cb);
      // Pencere yüklenirken istenen seçim main'de bekler; dinleyici kurulunca bir kez çekilir.
      void (ipcRenderer.invoke(KANALLAR.terminalSecSor) as Promise<unknown>).then((termId) => {
        if (terminalKimligiGecerli(termId) && secimDinleyicileri.has(cb)) cb(termId);
      });
      return () => {
        secimDinleyicileri.delete(cb);
      };
    },

    dosyaYolu(file) {
      if (typeof file !== 'object' || file === null) return '';
      if (typeof webUtils?.getPathForFile !== 'function') return '';
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return '';
      }
    },
  };

  contextBridge.exposeInMainWorld('ofis', kopru);
}
