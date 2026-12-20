// İş Kabul ek iş modu: serbest metin → kimlik sözlüğü → kimlik ve tutar maskesi → araçsız kapsam çıkarımı →
// yerelde geri çevirme → bakım işareti (`ekIs.kapsam`); kalemler → bakım kontrolü → etkin katalogla fiyat →
// `fiyat_karari` (`oneri`) → `ek_is_fiyati` kartı (`ekIs.kartAc`). Model rakam görmez ve üretmez; müşteri adı,
// alan adı ve tutar dış isteğe, loga ve olay yüküne girmez. Showcase'e yazım yalnız kartın onayıyla gider.
import {
  EkIsFiyatVerisiSemasi, FIYAT_KALEMLERI, KalemKoduSemasi, type EkIsKapsamParams, type EkIsKapsamSonucu,
  type EkIsKartAcParams, type EkIsKartAcSonucu, type FiyatGirdisi, type FiyatTeklifi, type KalemKodu, type Katalog,
} from '@ofis/contracts';
import type { FiyatServisi } from '../fiyat/servis.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { KapsamCikarimGirdisi, KapsamCikarimSonucu } from '../kapsam/cikarim.js';
import type { KapsamKalemTanimi } from '../kapsam/talimat.js';
import { geriCevir, kimlikMaskele } from '../kimlik/maske.js';
import { sikiTerimler, sozlukKur, type KimlikSozlukKaynagi } from '../kimlik/sozluk.js';
import type { MusteriDepo, MusteriYansimaSatiri } from '../musteri/depo.js';
import type { OneriServisi } from '../oneri/servis.js';
import { bakimTamamMi, type BakimKaynagi } from './bakimDurumu.js';
import { bakimdanAyir, bakimKarari } from './bakimKapsami.js';
import { bakimSorusu, ekIsKanitOzeti } from './sablon.js';

/** Kapsam çıkarımı (baslat dikişi: İş Kabul çalışanının hesabı ve modeli); sağlayıcı yoksa `form`. */
export interface EkIsCikarimi {
  cikar(g: KapsamCikarimGirdisi): Promise<KapsamCikarimSonucu<KalemKodu>>;
}

/** Modele giden kalem sözlüğü: yalnız kod ve tanım (fiyat, saat, tarife yok). */
export const EK_IS_KALEMLERI: readonly KapsamKalemTanimi<KalemKodu>[] = KalemKoduSemasi.options
  .map((kod) => ({ kod, tanim: FIYAT_KALEMLERI[kod].tanim }));

export interface EkIsServisSecenekleri {
  musteri: MusteriDepo;
  fiyat: FiyatServisi;
  oneri: OneriServisi;
  bakim: BakimKaynagi;
  cikarim: EkIsCikarimi | null;
  kimlik: KimlikSozlukKaynagi;
  saat?: () => number;
}

export class EkIsServisi {
  readonly #s: EkIsServisSecenekleri;
  readonly #saat: () => number;

  constructor(s: EkIsServisSecenekleri) {
    this.#s = s;
    this.#saat = s.saat ?? Date.now;
  }

  async kapsam(p: EkIsKapsamParams): Promise<EkIsKapsamSonucu> {
    const m = this.#musteri(p.musteriId);
    if (this.#s.cikarim === null) return { tur: 'form', neden: 'saglayici_yok' };
    const sozluk = sozlukKur(this.#s.kimlik);
    const maskeli = kimlikMaskele(p.metin, sozluk);
    const fqdnler = this.#s.kimlik.baglar().flatMap((b) => (b.tur === 'fqdn' && b.musteriId === m.id ? [b.deger] : []));
    const r = await this.#s.cikarim.cikar({ maskeli, sozluk, siki: sikiTerimler(m, fqdnler) });
    if (r.tur === 'form') return r;
    const kapsam = this.#s.fiyat.depo.etkin()?.katalog.bakimKapsami ?? [];
    // Bilinmeyen bakım durumunda işaret konmaz; kart açılışı (`kartAc`) bu durumda erteler.
    const bakimTamam = bakimTamamMi(this.#s.bakim, p.musteriId, this.#saat()) === true;
    const sorular = r.sorular.map((s) => geriCevir(s, maskeli.esleme));
    const kalemler = r.kalemler.map((k) => {
      const karar = bakimKarari(k, kapsam, bakimTamam);
      if (karar.tur === 'soru') sorular.push(bakimSorusu(karar.kalem, karar.azamiKarmasiklik));
      return {
        kalem: k.kalem, adet: k.adet, karmasiklik: k.karmasiklik,
        belirsizlik: k.belirsizlik === undefined ? null : geriCevir(k.belirsizlik, maskeli.esleme),
        kanit: geriCevir(k.kanit, maskeli.esleme), bakimKapsaminda: karar.tur === 'kapsamda',
      };
    });
    return { tur: 'kapsam', kalemler, sorular: [...new Set(sorular)], atilanAdet: r.atilanAdet };
  }

  kartAc(p: EkIsKartAcParams): EkIsKartAcSonucu {
    const m = this.#musteri(p.musteriId);
    if (p.ustTeklifId !== null) {
      const t = this.#s.musteri.teklif(p.ustTeklifId);
      if (t === null || t.silindi_at !== null || t.musteri_id !== p.musteriId) {
        throw new IpcHatasi('girdi_gecersiz', 'Üst teklif bu müşterinin değil');
      }
      // SÖZLEŞME-P: üst teklif kabul edilmiş ana teklif olmalı (Showcase aksi hâlde reddeder).
      if (t.tur !== 'ana' || t.durum !== 'kabul') throw new IpcHatasi('girdi_gecersiz', 'Üst teklif kabul edilmiş ana teklif değil');
    }
    const etkin = this.#s.fiyat.depo.etkin();
    if (etkin === null) return { tur: 'kalibrasyon_gerekli' };
    const kapsam = etkin.katalog.bakimKapsami;
    const bakimTamam = kapsam.length === 0 ? false : bakimTamamMi(this.#s.bakim, p.musteriId, this.#saat());
    if (bakimTamam === null) throw new IpcHatasi('yansima_eski', 'Bakım durumu bilinmiyor; önce yansımayı eşitleyin');
    const ayrim = bakimdanAyir(p.kalemler, kapsam, bakimTamam);
    if (ayrim.fiyatlanacak.length === 0) return { tur: 'bakim_kapsaminda', maddeler: ayrim.kapsamda };
    const girdi: FiyatGirdisi = { kalemler: ayrim.fiyatlanacak.map((f) => f.kalem), acil: p.acil };
    const sonuc = this.#s.fiyat.hesapla(girdi);
    if (sonuc.tur === 'kalibrasyon_gerekli') return sonuc;
    if (sonuc.tur === 'hata') {
      if (sonuc.kod === 'aciliyet_tanimsiz') throw new IpcHatasi('aciliyet_tanimsiz', 'Katalogda aciliyet çarpanı tanımlı değil');
      const satirlar = (sonuc.satirlar ?? []).map((i) => ayrim.fiyatlanacak[i]?.sira ?? i);
      return { tur: 'efor_gerekli', satirlar: satirlar.length > 0 ? satirlar : ayrim.fiyatlanacak.map((f) => f.sira) };
    }
    return { tur: 'kart', oneriId: this.#kart(p, m.ad, girdi, sonuc, etkin.katalog, ayrim.kapsamda.length) };
  }

  /** Aynı müşteri, üst teklif ve girdi özetiyle açık kart varsa o döner; bayat karar kapanır. */
  #kart(p: EkIsKartAcParams, musteriAdi: string, girdi: FiyatGirdisi, sonuc: FiyatTeklifi, katalog: Katalog, bakimdaki: number): number {
    const { fiyat, oneri } = this.#s;
    const simdi = this.#saat();
    const id = fiyat.depo.db.tx(() => {
      const acik = fiyat.depo.acikKarar(p.musteriId, girdi);
      if (acik !== null) {
        const s = acik.oneriId === null ? null : oneri.depo.al(acik.oneriId);
        // Yazımı uçmuş ya da makbuzu beklenen kart aynı işin tek kartıdır: ikinci `pricing_ref` açılmaz.
        if (s !== null && acik.durum === 'onaylandi' && (s.durum === 'uygulaniyor' || s.durum === 'uygulandi')) return s.id;
        const kartAcik = s !== null && (s.durum === 'acik' || s.durum === 'onay_bekliyor');
        if (kartAcik && acik.katalogSurumu === katalog.surum && acik.ustTeklifId === p.ustTeklifId) return s.id;
        if (s !== null && kartAcik) oneri.depo.gecersizYap(s, simdi);
        fiyat.depo.kararReddet(acik.ref, simdi);
      }
      const karar = fiyat.depo.kararAc({ musteriId: p.musteriId, ustTeklifId: p.ustTeklifId, kapsamKaynagi: p.kaynak, girdi, sonuc }, simdi);
      const veri = EkIsFiyatVerisiSemasi.parse({
        ...sonuc, tur: 'ek_is_fiyati', eylem: 'showcase_ek_is_teklifi', kararRef: karar.ref, ustTeklifId: p.ustTeklifId,
        kdvOraniBp: katalog.kdvOraniBp,
      });
      const dedupeKey = `ekis:${karar.ref}`;
      oneri.depo.ekle({
        // Onaylayan kişi teklifin hangi müşteriye yazılacağını kartta ve onay diyaloğunda görür.
        dedupeKey, musteriId: p.musteriId, hizmetId: null, varlik: musteriAdi, veri,
        kanitOzeti: ekIsKanitOzeti(girdi.kalemler.length, bakimdaki, p.kaynak),
      }, simdi);
      const yeni = oneri.depo.db.get<{ id: number }>('SELECT id FROM musteri_oneri WHERE dedupe_key = ?', dedupeKey);
      if (yeni === undefined) throw new Error('Ek iş kartı yazılamadı');
      fiyat.depo.oneriBagla(karar.ref, yeni.id);
      return yeni.id;
    });
    oneri.olay();
    return id;
  }

  #musteri(id: string): MusteriYansimaSatiri {
    const m = this.#s.musteri.musteri(id);
    if (m === null || m.silindi_at !== null) throw new IpcHatasi('musteri_yok', 'Müşteri yansımada yok');
    if (m.arsiv_at !== null) throw new IpcHatasi('girdi_gecersiz', 'Müşteri arşivde');
    return m;
  }
}
