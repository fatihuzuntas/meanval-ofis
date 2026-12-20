// Onay kutusu servisi: keşif gözleminden fark kartı, yansıma + bağ + Coolify + kasa FQDN'inden sahiplik/bağ
// kartı üretir; koşulu kalkan kart `gecersiz` olur. Okumalar ağsızdır; olay yükü yalnız sayı taşır.
import {
  ONERI_LISTE_AZAMI, OneriGuncellendiOlaySemasi, type OneriKarti, type OneriKartSonucu, type OneriKimlikParams,
  type OneriListeParams, type OneriListeSonucu, type OneriTuru,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { kayitliAlan } from '../kesif/alanAdi.js';
import type { KesifAnligi, KesifDepo } from '../kesif/depo.js';
import type { KesifAdayi } from '../kesif/kaynaklar.js';
import type { BagDepo } from '../musteri/bagDepo.js';
import { MUSTERI_YANIT_BAYT_BUTCESI, sirayiKirp } from '../musteri/butce.js';
import type { OlayYazici } from '../olayYazici.js';
import { BOS_ONERI_SAYILARI, OneriDepo, type KartTaslagi, type OneriSatiri } from './depo.js';
import { kesifFarklari, kesifKartiGecerliMi, type EslesenHizmet } from './kesifFarki.js';
import { sinyalKartlari, type SinyalHizmeti, type SinyalUygulamasi } from './sahiplikSinyali.js';

export class OneriHatasi extends Error {
  constructor(readonly kod: 'oneri_yok' | 'oneri_kapali' | 'makbuz_bekliyor' | 'reddedilemez', mesaj: string) {
    super(mesaj);
    this.name = 'OneriHatasi';
  }
}

export const GIZLI_ONERI_LISTESI: OneriListeSonucu = {
  gizli: true, kartlar: [], acikSayilari: { ...BOS_ONERI_SAYILARI },
};

export interface CoolifyGorunumu {
  ipler: ReadonlySet<string>;
  uygulamalar: readonly SinyalUygulamasi[];
}

export interface OneriServisSecenekleri {
  db: Db;
  bag: BagDepo;
  kesif: Pick<KesifDepo, 'anlik' | 'dnsSon'>;
  /** Keşif adayları (ağsız). */
  adaylar: () => readonly KesifAdayi[];
  coolify: () => CoolifyGorunumu;
  /** Kasa fatura FQDN'leri (baslat dikişi; kasa kilitliyse boş). */
  kasaFqdnleri: () => readonly string[];
  yazici?: Pick<OlayYazici, 'yaz'>;
  /** Ret işleminin içinde: kartın yerel kaydı kapanır (ek iş kararı, katalog önerisi). */
  reddedildi?: (s: OneriSatiri) => void;
  saat?: () => number;
}

interface HizmetSatiri {
  id: string; musteri_id: string; tur: string; tanimlayici: string | null; donem_bitis: string; revizyon: number | null;
  odeyen: string; hesap_sahibi: string; yansitma: string;
}

const SAHIPLIK = ['biz', 'musteri', 'bilinmiyor'] as const;
const sahiplikDegeri = (d: string): SinyalHizmeti['odeyen'] => SAHIPLIK.find((x) => x === d) ?? 'bilinmiyor';

function liste(ham: string | undefined): string[] {
  try {
    const d: unknown = JSON.parse(ham ?? '[]');
    return Array.isArray(d) ? d.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export class OneriServisi {
  readonly depo: OneriDepo;
  readonly #sec: OneriServisSecenekleri;
  readonly #saat: () => number;
  #sonSinyalImzasi: string | null = null;

  constructor(sec: OneriServisSecenekleri) {
    this.#sec = sec;
    this.depo = new OneriDepo(sec.db);
    this.#saat = sec.saat ?? Date.now;
  }

  liste(p: OneriListeParams = {}): OneriListeSonucu {
    if (p.yalnizSayilar === true) return { gizli: false, kartlar: [], acikSayilari: this.depo.acikSayilari() };
    const satirlar = this.depo.liste(p);
    const kartlar = satirlar.slice(0, ONERI_LISTE_AZAMI).flatMap((s) => {
      const k = this.depo.kart(s);
      return k === null ? [] : [k];
    });
    const sonuc: OneriListeSonucu = {
      gizli: false, kartlar, acikSayilari: this.depo.acikSayilari(),
      ...(satirlar.length > ONERI_LISTE_AZAMI ? { kirpildi: true } : {}),
    };
    // IPC çerçevesi 1 MiB'ta keser: kart verisi (ör. birleşebilir alacaklar) büyürse sondan kart atılır.
    const boyut = Buffer.byteLength(JSON.stringify(sonuc), 'utf8');
    if (boyut <= MUSTERI_YANIT_BAYT_BUTCESI) return sonuc;
    sirayiKirp([kartlar], [0], boyut + 20, MUSTERI_YANIT_BAYT_BUTCESI);
    return { ...sonuc, kirpildi: true };
  }

  kart(id: number): OneriKarti {
    const s = this.depo.al(id);
    const k = s === null ? null : this.depo.kart(s);
    if (k === null) throw new OneriHatasi('oneri_yok', 'Öneri yok');
    return k;
  }

  reddet(p: OneriKimlikParams): OneriKartSonucu {
    const s = this.depo.al(p.oneriId);
    if (s === null) throw new OneriHatasi('oneri_yok', 'Öneri yok');
    if (s.bekleyen_makbuz === 1 || s.durum === 'uygulaniyor') throw new OneriHatasi('makbuz_bekliyor', 'Belirsiz yazımın makbuzu bekleniyor');
    if (s.durum !== 'acik' && s.durum !== 'onay_bekliyor') throw new OneriHatasi('oneri_kapali', 'Öneri kapalı');
    // Reddedilen kart dönmez; açık alacak da dönem bitene dek görünmez kalırdı.
    if (s.tur === 'yillik_ucret_ihlali' || s.tur === 'yenileme_taslagi' || s.tur === 'tahsilat') {
      throw new OneriHatasi('reddedilemez', 'Bu kart için gerekçeli erteleme kullanılabilir');
    }
    // Reddedilen fatura kartı dönmezdi; alacak için "fatura gerekmez" ya da taslak iptali kullanılır.
    if (s.tur === 'fatura_taslagi' || s.tur === 'fatura_kesim') {
      throw new OneriHatasi('reddedilemez', 'Bu kart için "fatura gerekmez" ya da iptal kullanılabilir');
    }
    // Kabul edilmiş teklifin taksit kartı dönmezdi; plan girilene dek açık kalır.
    if (s.tur === 'teklif_taksidi') throw new OneriHatasi('reddedilemez', 'Kabul edilmiş teklifin taksit planı girilmeli');
    const simdi = this.#saat();
    this.#sec.db.tx(() => {
      if (s.approval_id !== null) {
        this.#sec.db.run("UPDATE approval SET status = 'ret', resolved_at = ? WHERE id = ? AND status = 'bekliyor'", simdi, s.approval_id);
      }
      this.#sec.db.run(`UPDATE musteri_oneri SET durum = 'reddedildi', approval_id = NULL, mutation_key = NULL,
        onizleme_hash = NULL, guncelleme_at = ?, karar_at = ? WHERE id = ?`, simdi, simdi, s.id);
      this.#sec.reddedildi?.(s);
    });
    this.olay();
    return { kart: this.kart(s.id) };
  }

  /** Alan adına eşleşen hizmet: `tanimlayici` ya da onaylı fqdn bağlı tek müşterinin tek etkin alan adı hizmeti. */
  eslesenHizmet(alan: string): EslesenHizmet | null {
    const sorgu = `SELECT id, musteri_id, tur, tanimlayici, donem_bitis, revizyon, odeyen, hesap_sahibi, yansitma
      FROM hizmet_yansima WHERE tur = 'alan_adi' AND aktif = 1 AND silindi_at IS NULL`;
    const dogrudan = this.#sec.db.all<HizmetSatiri>(`${sorgu} AND tanimlayici = ?`, alan);
    let secilen = dogrudan.length === 1 ? dogrudan[0] : undefined;
    if (dogrudan.length === 0) {
      const musteriler = new Set(this.#sec.bag.hepsi()
        .filter((b) => b.tur === 'fqdn' && b.durum === 'onayli' && kayitliAlan(b.deger) === alan).map((b) => b.musteri_id));
      const [tek] = musteriler;
      if (musteriler.size === 1 && tek !== undefined) {
        const adaylar = this.#sec.db.all<HizmetSatiri>(`${sorgu} AND musteri_id = ?`, tek);
        if (adaylar.length === 1) secilen = adaylar[0];
      }
    }
    if (secilen === undefined) return null;
    return {
      id: secilen.id, musteriId: secilen.musteri_id, donemBitis: secilen.donem_bitis, revizyon: secilen.revizyon,
      odeyen: secilen.odeyen, yansitma: secilen.yansitma,
    };
  }

  /** Keşif taramasının geri çağrısı: fark kartları ve koşulu kalkan kartların kapanışı. */
  kesifGozlemi(aday: KesifAdayi, onceki: KesifAnligi, yeni: KesifAnligi): void {
    const simdi = this.#saat();
    const hizmet = this.eslesenHizmet(aday.alan);
    // Var olan anahtar (her durum) yeniden yazılmaz; reddedilen dönmez, bitiş kartı çiftlenmez.
    const mevcut = this.depo.anahtarlar('kesif:');
    let degisti = false;
    for (const s of this.depo.bekleyenler('kesif_farki')) {
      const k = this.depo.kart(s);
      if (k?.veri.tur !== 'kesif_farki' || k.veri.alan !== aday.alan) continue;
      if (!kesifKartiGecerliMi(k.veri, hizmet, yeni, s.hizmet_id)) {
        this.depo.gecersizYap(s, simdi);
        // Geçersizleşen anahtar yeniden üretilebilir (ör. alan başka hizmete bağlandı).
        mevcut.delete(s.dedupe_key);
        degisti = true;
      }
    }
    const kartlar = kesifFarklari({
      alan: aday.alan, fqdnler: aday.fqdnler, onceki, yeni, hizmet, coolifyIpleri: this.#sec.coolify().ipler, mevcut,
    });
    for (const k of kartlar) degisti = this.depo.ekle(k, simdi) || degisti;
    if (degisti) this.olay();
  }

  /** Sahiplik ve bağ sinyalleri; girdiler değişmediyse iş yok. Değişiklik olduysa true. */
  sinyalTara(): boolean {
    const hizmetler = this.#sec.db.all<HizmetSatiri>(`SELECT id, musteri_id, tur, tanimlayici, donem_bitis, revizyon, odeyen,
      hesap_sahibi, yansitma FROM hizmet_yansima WHERE aktif = 1 AND silindi_at IS NULL ORDER BY id`);
    const baglar = this.#sec.bag.hepsi().map((b) => ({ musteriId: b.musteri_id, tur: b.tur, deger: b.deger, durum: b.durum }));
    const coolify = this.#sec.coolify();
    const adaylar = this.#sec.adaylar().flatMap((a) => a.fqdnler);
    const dnsler = new Map(adaylar.map((f) => [f, this.#sec.kesif.dnsSon(f)]));
    const kasa = this.#sec.kasaFqdnleri();
    const imza = JSON.stringify([hizmetler, baglar, [...coolify.ipler].sort(), coolify.uygulamalar, kasa,
      [...dnsler.values()].map((d) => d?.gozlem_at ?? null)]);
    if (imza === this.#sonSinyalImzasi) return false;
    const kartlar = sinyalKartlari({
      hizmetler: hizmetler.map((h) => ({
        id: h.id, musteriId: h.musteri_id, tur: h.tur, tanimlayici: h.tanimlayici, revizyon: h.revizyon,
        odeyen: sahiplikDegeri(h.odeyen), hesapSahibi: sahiplikDegeri(h.hesap_sahibi),
      })),
      baglar, kasaFqdnleri: kasa, coolifyIpleri: coolify.ipler, uygulamalar: coolify.uygulamalar, adaylar,
      dns: (f) => {
        const d = dnsler.get(f) ?? this.#sec.kesif.dnsSon(f);
        return d === null || d === undefined || d.durum !== 'tamam' ? null : { a: liste(d.a_json), cname: d.cname };
      },
    });
    const simdi = this.#saat();
    let degisti = this.#kapat(['sahiplik_onerisi', 'bag_onerisi'], kartlar, simdi);
    for (const k of kartlar) degisti = this.depo.ekle(k, simdi) || degisti;
    this.#sonSinyalImzasi = imza;
    if (degisti) this.olay();
    return degisti;
  }

  #kapat(turler: readonly OneriTuru[], kartlar: readonly KartTaslagi[], simdi: number): boolean {
    const gecerli = new Set(kartlar.map((k) => k.dedupeKey));
    let degisti = false;
    for (const tur of turler) {
      for (const s of this.depo.bekleyenler(tur)) {
        if (gecerli.has(s.dedupe_key)) continue;
        this.depo.gecersizYap(s, simdi);
        degisti = true;
      }
    }
    return degisti;
  }

  /** `oneri.guncellendi`: yalnız sayılar. */
  olay(): void {
    if (this.#sec.yazici === undefined) return;
    try {
      const s = this.depo.acikSayilari();
      const bakimAdedi = s.yillik_ucret_ihlali + s.yenileme_taslagi + s.fiyat + s.tahsilat;
      const faturaAdedi = s.fatura_taslagi + s.fatura_kesim + s.fatura_toplu_muaf;
      const fiyatAdedi = s.ek_is_fiyati + s.katalog_guncelleme + s.teklif_taksidi + s.site_fiyati;
      const eksikAdedi = s.kayit_duzeltme + s.odeme_silme + s.teklif_duzeltme + s.proje_taksidi + s.odeme_odendi;
      this.#sec.yazici.yaz(OneriGuncellendiOlaySemasi.parse({
        type: 'oneri.guncellendi', ts: this.#saat(),
        acikAdedi: s.kesif_farki + s.sahiplik_onerisi + s.bag_onerisi + bakimAdedi + faturaAdedi + fiyatAdedi + eksikAdedi,
        kesifFarkiAdedi: s.kesif_farki, sahiplikAdedi: s.sahiplik_onerisi, bagAdedi: s.bag_onerisi, bakimAdedi, faturaAdedi,
        fiyatAdedi,
      }));
    } catch {
      // Olay yazılamazsa ekran sonraki açılışta yine günceldir.
    }
  }

  /** Uygulayıcının kart satırına erişimi. */
  satir(id: number): OneriSatiri | null {
    return this.depo.al(id);
  }
}
