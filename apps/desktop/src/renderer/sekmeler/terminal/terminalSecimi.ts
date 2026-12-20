// Soru kutusunun terminal seçimi (`useTerminalSecimi`, SecimCipi.tsx'ten ayrıldı): terminal.secim, elle hedef/hesap,
// `yeni_proje` onay akışı (proje.yeniOner → proje.yeniKarar) ve terminal.isVer. Bellek kritikse açılış onayla
// (`bellekOnayi.tsx`, `kaynakOnayi`); kutu SecimCipi'de çizilir.
import { useCallback, useState, type ReactNode } from 'react';
import {
  ProjeYeniOnerSonucuSemasi, TerminalIsVerSonucuSemasi, TerminalSecimSonucuSemasi,
  type ProjeYeniOnerSonucu, type TerminalIsVerSonucu, type TerminalSecimSonucu,
} from '@ofis/contracts';
import type { RpcIstemcisi } from '../../durum/istemci.js';
import { hataMetni } from '../../durum/istemci.js';
import { baslikUret, hedefAdi, type TerminalSekmesi } from './TerminalPaneli.js';
import { kaynakOnayiParam, useBellekOnayi } from './bellekOnayi.js';
import { bellekKapiliKarar, kararCoz, kisiselKonuSlug, useOnayBirakici } from './yeniProjeKarar.js';

export const KONU_DESENI = /^[A-Za-z0-9_-]{1,120}$/;

function sekmeKur(veri: TerminalIsVerSonucu, hesapId: string, soru: string): TerminalSekmesi {
  const baslik = baslikUret(soru);
  return {
    termId: veri.termId, sessionId: veri.sessionId, hedef: veri.hedef, hesapId,
    baslik: baslik === '' ? hedefAdi(veri.hedef) : baslik, soru, uzaktan: veri.uzaktan === true,
  };
}

/** Elle hedef: proje ya da kişisel konu; hesap ayrıca. */
export type ElleHedef = { tur: 'proje'; projeId: string; ad: string } | { tur: 'kisisel'; konu: string } | null;

/** Çağıranın varsayılanları: Claude çalışanının hesabı/projesi ve hazır ek kimlikleri (elle çip seçimi önce gelir). */
export interface AcmaSecenekleri {
  hesapId?: string | undefined;
  projeId?: string | undefined;
  projeAd?: string | undefined;
  ekler?: readonly string[] | undefined;
}

export interface TerminalSecimi {
  secim: TerminalSecimSonucu | null;
  yeniOnay: ProjeYeniOnerSonucu | null;
  elle: ElleHedef;
  elleHesap: string | null;
  hata: string | null;
  /** Proje kaydedildi ama terminal açılamadı uyarısı. */
  uyari: string | null;
  mesgul: boolean;
  /** Bellek kritik onayı (sorulmuyorsa null). */
  bellekKutusu: ReactNode;
  /** Seçim yoksa önce seçer (GM önerisi gösterilip ikinci istekte açılır); yeni_proje onaydan geçer. */
  ac(soru: string, sec?: AcmaSecenekleri): Promise<TerminalSekmesi | null>;
  /** `yeni_proje` önerisi için `proje.yeniOner` ile aynı ekranda onay kartını açar. */
  yeniProjeOner(soru: string, sec?: AcmaSecenekleri): Promise<void>;
  /** Açık yeni proje onay kartında karar verir (onayla, kişisel konuda aç, reddet); `ekler` bellek onayından sonraki yeniden açılış için. */
  yeniProjeKarar(soru: string, karar: 'onayla' | 'reddet', kisiselKonuAc?: boolean, ekler?: readonly string[]): Promise<TerminalSekmesi | null>;
  /** `yeni_proje` önerisini proje açmadan doğrudan kişisel konuda başlatır. */
  kisiselAc(soru: string, sec?: AcmaSecenekleri): Promise<TerminalSekmesi | null>;
  /** `koru`: hedef aynı kalır (yalnız hesap değişir); null: GM seçsin. */
  degistir(hedef: ElleHedef | 'koru', hesapId: string | null, soru: string): Promise<void>;
  sifirla(): void;
}

function secimParamlari(soru: string, hedef: ElleHedef, hesapId: string | null) {
  return {
    soru,
    ...(hedef?.tur === 'proje' ? { projeId: hedef.projeId } : {}),
    ...(hedef?.tur === 'kisisel' ? { kisiselKonu: hedef.konu } : {}),
    ...(hesapId === null ? {} : { hesapId }),
  };
}

export function useTerminalSecimi(istemci: RpcIstemcisi, kayitModu: boolean): TerminalSecimi {
  const [secim, setSecim] = useState<TerminalSecimSonucu | null>(null);
  const [secimSorusu, setSecimSorusu] = useState<string | null>(null);
  const [yeniOnay, setYeniOnay] = useState<ProjeYeniOnerSonucu | null>(null);
  const [elle, setElle] = useState<ElleHedef>(null);
  const [elleHesap, setElleHesap] = useState<string | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [uyari, setUyari] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const { ref: bekleyen, birak } = useOnayBirakici(istemci);
  const { kapili, sor: bellekSor, kritikMi, kutu: bellekKutusu } = useBellekOnayi();

  const temizle = useCallback(() => {
    bekleyen.current = null;
    setSecim(null);
    setSecimSorusu(null);
    setYeniOnay(null);
    setElle(null);
    setElleHesap(null);
    setUyari(null);
  }, [bekleyen]);

  const sec = useCallback(async (soru: string, hedef: ElleHedef, hesapId: string | null) => {
    birak();
    setMesgul(true);
    setHata(null);
    setUyari(null);
    setYeniOnay(null);
    const s = await istemci.cagir('terminal.secim', secimParamlari(soru, hedef, hesapId), TerminalSecimSonucuSemasi);
    setMesgul(false);
    if (s === null) return null;
    if (!s.ok) {
      setHata(hataMetni(s));
      return null;
    }
    setSecim(s.veri);
    setSecimSorusu(soru.trim());
    return s.veri;
  }, [istemci, birak]);

  const yeniProjeOner = useCallback(async (soru: string, varsayilan: AcmaSecenekleri = {}): Promise<void> => {
    if (kayitModu || mesgul || secim?.hedef.tur !== 'yeni_proje' || soru.trim() === '') return;
    const h = secim.hedef;
    birak();
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('proje.yeniOner', {
      id: h.id,
      ad: h.ad,
      ...(h.kurum === undefined ? {} : { kurum: h.kurum }),
      soru,
      hesapId: secim.hesapId,
      ...(varsayilan.ekler === undefined || varsayilan.ekler.length === 0 ? {} : { ekler: [...varsayilan.ekler] }),
    }, ProjeYeniOnerSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      setHata(hataMetni(s));
      return;
    }
    bekleyen.current = s.veri.onayId;
    setYeniOnay(s.veri);
  }, [kayitModu, mesgul, secim, istemci, birak, bekleyen]);

  const yeniProjeKarar = useCallback(async (
    soru: string, karar: 'onayla' | 'reddet', kisiselKonuAc = false, ekler?: readonly string[],
  ): Promise<TerminalSekmesi | null> => {
    if (mesgul || yeniOnay === null) return null;
    if ((karar === 'onayla' || kisiselKonuAc) && kayitModu) return null;
    const onay = yeniOnay;
    bekleyen.current = null;
    setMesgul(true);
    setHata(null);
    const hesapId = secim?.hesapId ?? elleHesap ?? 'claude';
    const params = karar === 'onayla'
      ? { onayId: onay.onayId, karar, hash: onay.hash }
      : { onayId: onay.onayId, karar, ...(kisiselKonuAc ? { kisiselKonuAc: true as const } : {}) };
    const s = await bellekKapiliKarar(istemci, { sor: bellekSor, kritikMi }, params, { soru, hesapId, kisiselKonu: kisiselKonuSlug(onay.id), ekler });
    setMesgul(false);
    if (s === null) {
      bekleyen.current = onay.onayId;
      return null;
    }
    if (!s.ok) {
      setHata(hataMetni(s));
      if (s.kod === 'onay_kapali' || s.kod === 'onizleme_bayat') setYeniOnay(null);
      else bekleyen.current = onay.onayId;
      return null;
    }
    const c = kararCoz(s.veri, onay.ad);
    if (c.tur === 'terminal') {
      temizle();
      return sekmeKur(c.terminal, hesapId, soru);
    }
    setYeniOnay(null);
    if (c.tur === 'terminalsiz') {
      // Proje kayıtlı: hedef kayıtlı projeye döner, yeniden gönderince orada açılır.
      setSecim(null);
      setSecimSorusu(null);
      setElle({ tur: 'proje', projeId: c.projeId, ad: c.ad });
      setElleHesap(elleHesap ?? secim?.hesapId ?? null);
      setUyari(c.uyari);
    } else if (c.uyari !== undefined) setHata(c.uyari);
    return null;
  }, [kayitModu, mesgul, yeniOnay, secim, elleHesap, istemci, temizle, bekleyen, bellekSor, kritikMi]);

  const kisiselAc = useCallback(async (soru: string, varsayilan: AcmaSecenekleri = {}): Promise<TerminalSekmesi | null> => {
    if (kayitModu || mesgul || secim?.hedef.tur !== 'yeni_proje' || soru.trim() === '') return null;
    birak();
    setMesgul(true);
    setHata(null);
    const konu = kisiselKonuSlug(secim.hedef.id);
    const hesapId = secim.hesapId;
    const b = await kapili((onay) => istemci.cagir('terminal.isVer', {
      soru,
      kisiselKonu: konu,
      hesapId,
      ...(varsayilan.ekler === undefined || varsayilan.ekler.length === 0 ? {} : { ekler: [...varsayilan.ekler] }),
      ...kaynakOnayiParam(onay),
    }, TerminalIsVerSonucuSemasi));
    setMesgul(false);
    if (b === null) return null;
    if (!b.ok) {
      setHata(hataMetni(b));
      return null;
    }
    temizle();
    return sekmeKur(b.veri, hesapId, soru);
  }, [kayitModu, mesgul, secim, istemci, temizle, birak, kapili]);

  const ac = useCallback(async (soru: string, varsayilan: AcmaSecenekleri = {}): Promise<TerminalSekmesi | null> => {
    if (kayitModu || mesgul || soru.trim() === '') return null;
    const hedef: ElleHedef = elle ?? (varsayilan.projeId === undefined ? null
      : { tur: 'proje', projeId: varsayilan.projeId, ad: varsayilan.projeAd ?? varsayilan.projeId });
    const hesap = elleHesap ?? varsayilan.hesapId ?? null;
    if (secim?.guven === 'gm' && secimSorusu !== soru.trim()) {
      await sec(soru, hedef, hesap);
      return null;
    }
    let s = secim;
    if (s === null) {
      s = await sec(soru, hedef, hesap);
      // GM'nin önerdiği hedef önce çipte görünür; kullanıcı onaylamadan terminal açılmaz.
      if (s === null || s.guven === 'gm') return null;
    }
    // Yeni proje önerisi onay kartından geçer; Enter kendiliğinden ofis.yaml yazmaz.
    if (s.hedef.tur === 'yeni_proje') {
      if (yeniOnay === null) await yeniProjeOner(soru, varsayilan);
      return null;
    }
    setMesgul(true);
    setHata(null);
    const hedefParam = s.hedef.tur === 'proje' ? { projeId: s.hedef.projeId } : { kisiselKonu: s.hedef.konu };
    const hesapId = s.hesapId;
    const b = await kapili((onay) => istemci.cagir('terminal.isVer', {
      soru,
      ...hedefParam,
      hesapId,
      ...(varsayilan.ekler === undefined || varsayilan.ekler.length === 0 ? {} : { ekler: [...varsayilan.ekler] }),
      ...kaynakOnayiParam(onay),
    }, TerminalIsVerSonucuSemasi));
    setMesgul(false);
    if (b === null) return null;
    if (!b.ok) {
      setHata(hataMetni(b));
      return null;
    }
    temizle();
    return sekmeKur(b.veri, hesapId, soru);
  }, [kayitModu, mesgul, secim, secimSorusu, yeniOnay, sec, yeniProjeOner, elle, elleHesap, istemci, temizle, kapili]);

  const degistir = useCallback(async (hedef: ElleHedef | 'koru', hesapId: string | null, soru: string) => {
    // Hesap değişince GM'nin seçtiği kayıtlı hedef açık seçime çevrilir: yeniden GM turu yok.
    const mevcut: ElleHedef = hedef !== 'koru' ? hedef : elle ?? (secim === null || secim.hedef.tur === 'yeni_proje' ? null
      : secim.hedef.tur === 'proje' ? { tur: 'proje', projeId: secim.hedef.projeId, ad: secim.hedef.ad }
        : { tur: 'kisisel', konu: secim.hedef.konu });
    birak();
    setElle(mevcut);
    setElleHesap(hesapId);
    setSecim(null);
    setYeniOnay(null);
    setHata(null);
    setUyari(null);
    if (mevcut !== null && soru.trim() !== '' && !kayitModu) await sec(soru, mevcut, hesapId);
  }, [secim, sec, kayitModu, elle, birak]);

  const sifirla = useCallback(() => {
    birak();
    setSecim(null);
    setSecimSorusu(null);
    setYeniOnay(null);
    setHata(null);
    setUyari(null);
  }, [birak]);

  return {
    secim, yeniOnay, elle, elleHesap, hata, uyari, mesgul, bellekKutusu, ac, yeniProjeOner, yeniProjeKarar, kisiselAc, degistir, sifirla,
  };
}
