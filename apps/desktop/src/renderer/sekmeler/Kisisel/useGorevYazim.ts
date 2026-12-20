// Google Tasks yazımı: iyimser tamamlama, ekle/güncelle/sil. Her başarıdan sonra liste yeniden okunur.
import { useEffect, useState } from 'react';
import { TakvimGorevSilSonucuSemasi, TakvimGorevYazimSonucuSemasi, type TakvimListeSonucu } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { GOREV_YAZMA_IZNI, gorevAnahtari, iyimserUygula, type TakvimGorevi } from './takvimGosterim.js';

export interface GorevHatasi { readonly metin: string; readonly yenidenBaglan: boolean }
export interface GorevGuncelleme { baslik?: string; not?: string | null; vadeGun?: string | null }

export interface GorevYazimi {
  /** İyimser tamamlamalar uygulanmış liste (veri yoksa null). */
  readonly veri: TakvimListeSonucu | null;
  readonly hata: GorevHatasi | null;
  readonly mesgul: boolean;
  tamamla(g: TakvimGorevi, tamamlandi: boolean): Promise<void>;
  ekle(p: { kaynakId: string; baslik: string; not?: string; vadeGun?: string }): Promise<boolean>;
  guncelle(g: TakvimGorevi, p: GorevGuncelleme): Promise<boolean>;
  sil(g: TakvimGorevi): Promise<boolean>;
  hatayiKapat(): void;
}

export function useGorevYazim(veri: TakvimListeSonucu | null, yenile: () => void): GorevYazimi {
  const { istemci } = useOfis();
  const [bekleyen, setBekleyen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [hata, setHata] = useState<GorevHatasi | null>(null);
  const [mesgul, setMesgul] = useState(false);
  // Taze liste gelince iyimser değerler düşer (sunucu doğrusu geçerli).
  useEffect(() => { setBekleyen(new Map()); }, [veri]);

  function hataKur(s: { kod: string; mesaj: string }) {
    setHata({ metin: hataMetni(s), yenidenBaglan: s.kod === GOREV_YAZMA_IZNI });
    if (s.kod === 'google_gorev_yok') yenile();
  }

  async function tamamla(g: TakvimGorevi, tamamlandi: boolean) {
    const k = gorevAnahtari(g);
    setHata(null);
    setBekleyen((m) => new Map(m).set(k, tamamlandi));
    const s = await istemci.cagir('takvim.gorevGuncelle', { kaynakId: g.kaynakId, gorevId: g.gorevId, tamamlandi }, TakvimGorevYazimSonucuSemasi);
    if (s === null) return;
    if (s.ok) { yenile(); return; }
    setBekleyen((m) => { const y = new Map(m); y.delete(k); return y; });
    hataKur(s);
  }
  async function ekle(p: { kaynakId: string; baslik: string; not?: string; vadeGun?: string }) {
    setHata(null);
    setMesgul(true);
    const s = await istemci.cagir('takvim.gorevEkle', p, TakvimGorevYazimSonucuSemasi);
    setMesgul(false);
    if (s === null) return false;
    if (!s.ok) { hataKur(s); return false; }
    yenile();
    return true;
  }
  async function guncelle(g: TakvimGorevi, p: GorevGuncelleme) {
    setHata(null);
    setMesgul(true);
    const s = await istemci.cagir('takvim.gorevGuncelle', { kaynakId: g.kaynakId, gorevId: g.gorevId, ...p }, TakvimGorevYazimSonucuSemasi);
    setMesgul(false);
    if (s === null) return false;
    if (!s.ok) { hataKur(s); return false; }
    yenile();
    return true;
  }
  async function sil(g: TakvimGorevi) {
    setHata(null);
    setMesgul(true);
    const s = await istemci.cagir('takvim.gorevSil', { kaynakId: g.kaynakId, gorevId: g.gorevId }, TakvimGorevSilSonucuSemasi);
    setMesgul(false);
    if (s === null) return false;
    if (!s.ok) { hataKur(s); return false; }
    yenile();
    return true;
  }

  return {
    veri: veri === null ? null : iyimserUygula(veri, bekleyen),
    hata, mesgul, tamamla, ekle, guncelle, sil, hatayiKapat: () => setHata(null),
  };
}
