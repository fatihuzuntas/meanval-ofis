// Telefondan Google görevi (mobil-uygulama §5): `gorev.tamamla`, `gorev.ekle`, `gorev.guncelle`, `gorev.sil`. Telefon kaynak kimliğini
// görmez; görev Bugün paketinde opak `g:` kimliğiyle gelir ve burada güncel görev listesinden çözülür.
// Apple (EventKit) görevleri salt okunur kalır.
import { createHash } from 'node:crypto';
import { TEL_GOREV_NOTU_SINIRI, type SonucKodu, type TelYuk } from '@ofis/mobil-protokol';
import { GoogleHatasi } from '../google/oauth.js';
import { KasaKilitli } from '../kisisel/kasa.js';
import { TakvimHatasi } from '../kisisel/takvim/depo.js';
import { gecerliGun } from '../kisisel/takvim/gorevYazma.js';
import { TakvimKapali, type TakvimServisi } from '../kisisel/takvim/servis.js';
import type { IslemSonucu } from './gelen.js';

type GorevTamamlaYuku = Extract<TelYuk, { tur: 'gorev.tamamla' }>;
type GorevEkleYuku = Extract<TelYuk, { tur: 'gorev.ekle' }>;
type GorevGuncelleYuku = Extract<TelYuk, { tur: 'gorev.guncelle' }>;
type GorevSilYuku = Extract<TelYuk, { tur: 'gorev.sil' }>;
type TakvimGorevi = ReturnType<TakvimServisi['liste']>['gorevler'][number];

export interface MobilGorevKurulumu {
  takvim: () => TakvimServisi | null;
  /** Kişisel kasa açık mı (kilitliyse yazım yok). */
  kasaAcik: () => boolean;
  /** Sınıfın metni telefona gidebilir mi; gizli not telefondan değiştirilemez. Verilmezse hepsi izinli. */
  metinIzinli?: (sinif: string) => boolean;
}

/** Bugün paketindeki Google görev kimliği: `g:` + base64url(sha256(kaynakId \n extId)) ilk 22 karakter. */
export function googleGorevKimligi(kaynakId: string, gorevId: string): string {
  return `g:${createHash('sha256').update(`${kaynakId}\n${gorevId}`, 'utf8').digest('base64url').slice(0, 22)}`;
}

const ret = (kod: SonucKodu): IslemSonucu => ({ durum: 'ret', kod });

/** Yazılabilir takvim servisi ya da ret sonucu. */
function servis(k: MobilGorevKurulumu): TakvimServisi | IslemSonucu {
  if (!k.kasaAcik()) return ret('kasa_kilitli');
  const t = k.takvim();
  if (t === null || !t.etkinMi()) return ret('desteklenmiyor');
  return t;
}

function hataSonucu(hata: unknown): IslemSonucu {
  if (hata instanceof KasaKilitli) return ret('kasa_kilitli');
  if (hata instanceof TakvimKapali) return ret('desteklenmiyor');
  if (hata instanceof TakvimHatasi) return ret(hata.kod === 'kaynak_yok' ? 'gorev_yok' : 'salt_okunur');
  if (hata instanceof GoogleHatasi) {
    if (hata.kod === 'gorev_yok') return ret('gorev_yok');
    if (hata.kod === 'yazma_izni' || hata.kod === 'yeniden_baglan') return ret('google_yazma_izni');
    // Kota, beklenmedik yanıt, API kapalı: kesin red.
    return ret('google_hata');
  }
  throw hata;
}

/** Opak `g:` kimliğini güncel Google görev önbelleğinden çözer (bugün tamamlananlar dahil). */
function gorevCoz(t: TakvimServisi, gorevId: string): TakvimGorevi | undefined {
  const liste = t.liste(1);
  const googleKaynaklari = new Set(liste.kaynaklar.filter(x => x.tur === 'google' && x.icerik === 'gorev').map(x => x.id));
  return liste.gorevler.find(x => googleKaynaklari.has(x.kaynakId) && googleGorevKimligi(x.kaynakId, x.gorevId) === gorevId);
}

/** İdempotent: görev zaten tamamlandıysa yeniden yazılmaz (kurtarmada da güvenli). */
export async function mobilGorevTamamla(k: MobilGorevKurulumu, yuk: GorevTamamlaYuku): Promise<IslemSonucu> {
  const t = servis(k);
  if (!('liste' in t)) return t;
  try {
    const g = gorevCoz(t, yuk.gorevId);
    if (g === undefined) return ret('gorev_yok');
    if (g.tamamlandi) return { durum: 'tamam' };
    await t.gorevGuncelle({ kaynakId: g.kaynakId, gorevId: g.gorevId, tamamlandi: true });
    return { durum: 'tamam' };
  } catch (hata) {
    return hataSonucu(hata);
  }
}

/**
 * Varsayılan listeye ekler. Google'da tekrar anahtarı olmadığından kurtarılabilir değildir; ağ hatasında
 * görev oluşmuş olabilir: `belirsiz` döner (telefon kendiliğinden yinelemez). POST başarılıysa sonraki
 * önbellek hatası yazım katmanında yutulur (`tamam`).
 */
export async function mobilGorevEkle(k: MobilGorevKurulumu, yuk: GorevEkleYuku): Promise<IslemSonucu> {
  if (yuk.vadeGun !== undefined && !gecerliGun(yuk.vadeGun)) return ret('gecersiz_yuk');
  const t = servis(k);
  if (!('liste' in t)) return t;
  let kaynakId: string | null;
  try {
    kaynakId = await t.varsayilanGorevKaynagi();
  } catch (hata) {
    return hataSonucu(hata);
  }
  if (kaynakId === null) return ret('desteklenmiyor');
  try {
    await t.gorevEkle({ kaynakId, baslik: yuk.baslik, ...(yuk.vadeGun === undefined ? {} : { vadeGun: yuk.vadeGun }) });
    return { durum: 'tamam' };
  } catch (hata) {
    // Yalnız zaman aşımı / bağlantı kopması / 5xx (`ag`) belirsizdir: görev oluşmuş olabilir.
    if (hata instanceof GoogleHatasi && hata.kod === 'ag') return { durum: 'belirsiz', kod: 'belirsiz' };
    return hataSonucu(hata);
  }
}

/**
 * Yalnız gönderilen alanlar yazılır; kurtarmada yeniden yürür (son yazan kazanır: Mac kapalıyken Google'da
 * yapılan değişikliği zarf ömrü içinde geri çevirebilir, kabul edildi). Not
 * Mac'te telefon sınırından uzunsa telefon onu görmemiştir: not alanı değiştirilemez (`salt_okunur`).
 */
export async function mobilGorevGuncelle(k: MobilGorevKurulumu, yuk: GorevGuncelleYuku): Promise<IslemSonucu> {
  if (typeof yuk.vadeGun === 'string' && !gecerliGun(yuk.vadeGun)) return ret('gecersiz_yuk');
  const t = servis(k);
  if (!('liste' in t)) return t;
  try {
    const g = gorevCoz(t, yuk.gorevId);
    if (g === undefined) return ret('gorev_yok');
    const n = g.not;
    const notGizli = n !== null && n.deger !== '' && k.metinIzinli !== undefined && !k.metinIzinli(n.sinif);
    if (yuk.not !== undefined && (g.notKirpildi === true || notGizli || (n?.deger.length ?? 0) > TEL_GOREV_NOTU_SINIRI)) return ret('salt_okunur');
    await t.gorevGuncelle({
      kaynakId: g.kaynakId, gorevId: g.gorevId,
      ...(yuk.baslik === undefined ? {} : { baslik: yuk.baslik }),
      ...(yuk.not === undefined ? {} : { not: yuk.not === '' ? null : yuk.not }),
      ...(yuk.vadeGun === undefined ? {} : { vadeGun: yuk.vadeGun }),
      ...(yuk.tamamlandi === undefined ? {} : { tamamlandi: yuk.tamamlandi }),
    });
    return { durum: 'tamam' };
  } catch (hata) {
    return hataSonucu(hata);
  }
}

/** Silme: Google'da tekrar anahtarı yok; ağ hatasında silinmiş olabilir (`belirsiz`). */
export async function mobilGorevSil(k: MobilGorevKurulumu, yuk: GorevSilYuku): Promise<IslemSonucu> {
  const t = servis(k);
  if (!('liste' in t)) return t;
  try {
    const g = gorevCoz(t, yuk.gorevId);
    if (g === undefined) return ret('gorev_yok');
    await t.gorevSil({ kaynakId: g.kaynakId, gorevId: g.gorevId });
    return { durum: 'tamam' };
  } catch (hata) {
    if (hata instanceof GoogleHatasi && hata.kod === 'ag') return { durum: 'belirsiz', kod: 'belirsiz' };
    return hataSonucu(hata);
  }
}
