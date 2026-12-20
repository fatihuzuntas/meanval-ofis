// Google Tasks yazımı: yalnız `google` + `gorev` kaynağına ekle/güncelle/sil. Önce Google'a yazılır, sonra
// `calendar_task` önbelleği anında güncellenir (sonraki senkronu beklemeden). Onay kapısı yok (kişisel, geri alınabilir).
import type {
  TakvimGorevEkleParams, TakvimGorevGuncelleParams, TakvimGorevSilParams, TakvimGorevSilSonucu, TakvimGorevYazimSonucu,
} from '@ofis/contracts';
import type { GoogleApi, GoogleGorev } from '../../google/api.js';
import { GoogleHatasi } from '../../google/oauth.js';
import { IpcHatasi } from '../../ipc/tipler.js';
import { TakvimHatasi, type TakvimDeposu } from './depo.js';
import { googleGorevNormalize } from './googleKaynak.js';
import { gunMu, type KaynakKaydi } from './tipler.js';

export interface GorevYazmaBaglami {
  depo: TakvimDeposu;
  api: GoogleApi;
  simdi: number;
  /** Önbellek bu kaynak için güncellendi (süren senkronun görev sonucu atılır). */
  dokundu: (kaynakId: string) => void;
}

/** Takvimde gerçekten var olan gün (2026-02-31 gibi taşan tarih reddedilir). */
export function gecerliGun(gun: string): boolean {
  return gunMu(gun) && new Date(`${gun}T00:00:00Z`).toISOString().slice(0, 10) === gun;
}

function gunDenetle(gun: string | null | undefined): void {
  if (typeof gun === 'string' && !gecerliGun(gun)) throw new IpcHatasi('gecersiz_istek', 'Vade günü geçersiz');
}

/** Kaynak Google görev listesi ve bağlantısı bağlı olmalı. */
function yazilabilir(d: TakvimDeposu, kaynakId: string): { kaynak: KaynakKaydi; baglantiId: string } {
  const kaynak = d.kaynaklar().find(k => k.id === kaynakId);
  if (kaynak === undefined) throw new TakvimHatasi('kaynak_yok');
  if (kaynak.tur !== 'google' || kaynak.icerik !== 'gorev') throw new TakvimHatasi('salt_okunur');
  const baglanti = d.baglantilar().find(b => b.id === kaynak.baglantiId);
  if (baglanti === undefined) throw new GoogleHatasi('baglanti_yok');
  if (baglanti.durum !== 'bagli') throw new GoogleHatasi('yeniden_baglan');
  // Kapsamı olmadığı bilinen bağlantı Google'a gitmeden reddedilir.
  if (!baglanti.yazma) throw new GoogleHatasi('yazma_izni');
  return { kaynak, baglantiId: baglanti.id };
}

/**
 * Jeton yenilenemezse bağlantı ve kaynakları senkrondaki gibi `yeniden_baglan` olur; kapsam yetersizse
 * bağlantı kalıcı olarak "yazma yok" işaretlenir (yeniden bağlanınca jeton kapsamıyla düzelir).
 */
async function baglantiyla<T>(b: GorevYazmaBaglami, baglantiId: string, is: () => Promise<T>): Promise<T> {
  try {
    return await is();
  } catch (hata) {
    if (hata instanceof GoogleHatasi && hata.kod === 'yeniden_baglan') {
      b.depo.baglantiDurum(baglantiId, 'yeniden_baglan');
      for (const k of b.depo.kaynaklar()) if (k.baglantiId === baglantiId) b.depo.durumYaz(k.id, 'yeniden_baglan');
    }
    if (hata instanceof GoogleHatasi && hata.kod === 'yazma_izni') b.depo.baglantiYazmaYaz(baglantiId, false);
    throw hata;
  }
}

/**
 * Google yazımı başarılı oldu: önbellek güncellenir. Kaynak bu arada kaldırıldıysa `kaynak_yok` (FK hatası
 * yerine); diğer önbellek hataları (kasa kilitlendi vb.) yutulur, sonraki senkron düzeltir.
 */
function onbellegeIsle(b: GorevYazmaBaglami, kaynakId: string, is: () => void): void {
  b.dokundu(kaynakId);
  let varMi: boolean;
  try {
    varMi = b.depo.kaynaklar().some(k => k.id === kaynakId);
  } catch {
    return;
  }
  if (!varMi) throw new TakvimHatasi('kaynak_yok');
  try {
    is();
  } catch {
    // Google doğru kaynaktır; önbellek senkronla tazelenir.
  }
}

function onbellegeYaz(b: GorevYazmaBaglami, kaynakId: string, g: GoogleGorev): void {
  const girdi = googleGorevNormalize(g, b.simdi);
  onbellegeIsle(b, kaynakId, () => {
    if (girdi === null) b.depo.gorevKaydiSil(kaynakId, g.id);
    else b.depo.gorevKaydet(kaynakId, girdi);
  });
}

export async function gorevEkle(b: GorevYazmaBaglami, p: TakvimGorevEkleParams): Promise<TakvimGorevYazimSonucu> {
  gunDenetle(p.vadeGun);
  const { kaynak, baglantiId } = yazilabilir(b.depo, p.kaynakId);
  const g = await baglantiyla(b, baglantiId, () => b.api.gorevEkle(baglantiId, kaynak.veri.harici, {
    baslik: p.baslik, ...(p.not === undefined ? {} : { not: p.not }), ...(p.vadeGun === undefined ? {} : { vadeGun: p.vadeGun }),
  }));
  onbellegeYaz(b, kaynak.id, g);
  return { kaynakId: kaynak.id, gorevId: g.id };
}

export async function gorevGuncelle(b: GorevYazmaBaglami, p: TakvimGorevGuncelleParams): Promise<TakvimGorevYazimSonucu> {
  gunDenetle(p.vadeGun);
  const { kaynak, baglantiId } = yazilabilir(b.depo, p.kaynakId);
  let g: GoogleGorev;
  try {
    g = await baglantiyla(b, baglantiId, () => b.api.gorevGuncelle(baglantiId, kaynak.veri.harici, p.gorevId, {
      ...(p.baslik === undefined ? {} : { baslik: p.baslik }), ...(p.not === undefined ? {} : { not: p.not }),
      ...(p.vadeGun === undefined ? {} : { vadeGun: p.vadeGun }), ...(p.tamamlandi === undefined ? {} : { tamamlandi: p.tamamlandi }),
    }));
  } catch (hata) {
    // Google'da artık yok: önbellekteki eski satır da düşer.
    if (hata instanceof GoogleHatasi && hata.kod === 'gorev_yok') onbellegeIsle(b, kaynak.id, () => b.depo.gorevKaydiSil(kaynak.id, p.gorevId));
    throw hata;
  }
  onbellegeYaz(b, kaynak.id, g);
  return { kaynakId: kaynak.id, gorevId: g.id };
}

export async function gorevSil(b: GorevYazmaBaglami, p: TakvimGorevSilParams): Promise<TakvimGorevSilSonucu> {
  const { kaynak, baglantiId } = yazilabilir(b.depo, p.kaynakId);
  const silindi = await baglantiyla(b, baglantiId, () => b.api.gorevSil(baglantiId, kaynak.veri.harici, p.gorevId));
  onbellegeIsle(b, kaynak.id, () => b.depo.gorevKaydiSil(kaynak.id, p.gorevId));
  return { kaynakId: kaynak.id, gorevId: p.gorevId, silindi };
}

/**
 * Yeni görevin hedefi: görev kaynağı olan ilk bağlı Google bağlantısında Google'ın `@default` listesi;
 * eşleşen kaynak yoksa (ya da liste çözülemezse) o bağlantının ilk görev kaynağı. Yazma izinsiz bağlantı
 * atlanır; görev kaynağı hiç yoksa null.
 */
export async function varsayilanGorevKaynagi(b: GorevYazmaBaglami): Promise<string | null> {
  let izinsiz = false;
  for (const baglanti of b.depo.baglantilar()) {
    if (baglanti.durum !== 'bagli') continue;
    const kaynaklar = b.depo.kaynaklar().filter(k => k.tur === 'google' && k.icerik === 'gorev' && k.baglantiId === baglanti.id);
    const ilk = kaynaklar[0];
    if (ilk === undefined) continue;
    if (!baglanti.yazma) { izinsiz = true; continue; }
    let listeId: string | null = null;
    try {
      listeId = await baglantiyla(b, baglanti.id, () => b.api.varsayilanGorevListesi(baglanti.id));
    } catch (hata) {
      if (!(hata instanceof GoogleHatasi && hata.kod === 'yanit')) throw hata;
    }
    return (kaynaklar.find(k => k.veri.harici === listeId) ?? ilk).id;
  }
  // Görev kaynağı var ama hiçbir bağlantının yazma izni yok: yeniden bağlanma gerekir.
  if (izinsiz) throw new GoogleHatasi('yazma_izni');
  return null;
}
