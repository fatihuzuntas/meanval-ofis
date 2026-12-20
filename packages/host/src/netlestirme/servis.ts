// Netleştirme servisi: ağsız kaynaklardan aday kümeleme, kuyruk görünümü, kart/taslak yönetimi,
// erteleme, toplu eleme, geri alma ve isimsiz `netlestirme.guncellendi` olayı.
import {
  NETLESTIRME_KUYRUK_AZAMI, NetlestirmeGuncellendiOlaySemasi, type NetlestirmeAdayTuru, type NetlestirmeErteleSonucu,
  type NetlestirmeGeriAlParams, type NetlestirmeGeriAlSonucu, type NetlestirmeIlgili, type NetlestirmeKapsam,
  type NetlestirmeKarti, type NetlestirmeKartSonucu, type NetlestirmeKartYazimSonucu, type NetlestirmeKumeParams,
  type NetlestirmeKuyrukOgesi, type NetlestirmeKuyrukParams, type NetlestirmeKuyrukSonucu,
  type NetlestirmeTaslakKaydetParams, type NetlestirmeTopluEleParams, type NetlestirmeTopluEleSonucu,
  type NetlestirmeYenileSonucu, type OfisYaml,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { gunFarki, istanbulGunu } from '../finans/tarih.js';
import type { BagDepo } from '../musteri/bagDepo.js';
import type { MusteriDepo } from '../musteri/depo.js';
import type { OlayYazici } from '../olayYazici.js';
import { kumeDurumuHesapla, NetlestirmeDepo, NetlestirmeHatasi, uyeCoz, type AdaySatiri } from './depo.js';
import type { YerelKlasorKaydi } from './klasorTara.js';
import {
  ilgiliOlabilirHesapla, kumele, type KumeleCoolifyGirdisi, type KumeleKesifGirdisi, type KumeleRepoGirdisi,
} from './kumele.js';
import { kumePuaniHesapla, siraKarsilastir } from './puan.js';
import { dogrulanmaYuzdesi, onerileriHesapla, varsayilanTaslak } from './taslak.js';

export const GIZLI_KUYRUK = (kapsam: NetlestirmeKapsam): NetlestirmeKuyrukSonucu => ({
  gizli: true, kapsam, sayilar: { acik: 0, ertelenen: 0, elenen: 0, yazildi: 0 }, ogeler: [],
});

export const GIZLI_KART: NetlestirmeKartSonucu = { gizli: true, kart: null };

export interface NetlestirmeKaynaklari {
  repolar: () => readonly KumeleRepoGirdisi[];
  coolify: () => { ipler: ReadonlySet<string>; uygulamalar: readonly KumeleCoolifyGirdisi[] };
  kesif: () => readonly KumeleKesifGirdisi[];
  klasorler: () => readonly YerelKlasorKaydi[];
  etkin: () => OfisYaml | null;
  yolCoz?: (yol: string) => string;
  /** Kasa fatura FQDN'leri (baslat dikişi; kasa kilitliyse boş). */
  kasaFqdnleri: () => readonly string[];
}

export interface NetlestirmeServisSecenekleri {
  db: Db;
  musteriDepo: MusteriDepo;
  bagDepo: BagDepo;
  kaynaklar: NetlestirmeKaynaklari;
  yazici?: Pick<OlayYazici, 'yaz'>;
  saat?: () => number;
}

const TUR_ONCELIGI: readonly NetlestirmeAdayTuru[] = ['fqdn', 'coolify', 'repo', 'klasor'];

function baslikSec(uyeler: readonly ReturnType<typeof uyeCoz>[]): string {
  for (const tur of TUR_ONCELIGI) {
    const u = uyeler.find((x) => x.tur === tur);
    if (u !== undefined) return (u.kanit.etiket ?? u.anahtar.replace(/^(repo|fqdn|coolify|klasor):/, '')).slice(0, 300);
  }
  return (uyeler[0]?.anahtar ?? '').slice(0, 300);
}

export class NetlestirmeServisi {
  readonly depo: NetlestirmeDepo;
  readonly #sec: NetlestirmeServisSecenekleri;
  readonly #saat: () => number;

  constructor(sec: NetlestirmeServisSecenekleri) {
    this.#sec = sec;
    this.depo = new NetlestirmeDepo(sec.db);
    this.#saat = sec.saat ?? Date.now;
  }

  /** Ağsız yeniden hesap: tüm yerel gözlem ve yansımayı okuyup kümeler ve aday tablosunu günceller. */
  yenile(): NetlestirmeYenileSonucu {
    const simdi = this.#saat();
    const bugun = istanbulGunu(simdi);
    const coolify = this.#sec.kaynaklar.coolify();
    const etkin = this.#sec.kaynaklar.etkin();
    const hizmetler = this.#sec.musteriDepo.hizmetler()
      .filter((h) => h.silindi_at === null)
      .map((h) => ({
        id: h.id, musteriId: h.musteri_id, tur: h.tur, tanimlayici: h.tanimlayici,
        donemBitis: h.donem_bitis, hesapSahibi: h.hesap_sahibi, odeyen: h.odeyen,
        yansitma: h.yansitma, aktif: h.aktif === 1,
      }));
    const baglar = this.#sec.bagDepo.hepsi().map((b) => ({
      musteriId: b.musteri_id, tur: b.tur, deger: b.deger, durum: b.durum,
    }));
    const cikti = kumele({
      repolar: this.#sec.kaynaklar.repolar(),
      coolify: coolify.uygulamalar,
      kesif: this.#sec.kaynaklar.kesif(),
      klasorler: this.#sec.kaynaklar.klasorler(),
      hizmetler, baglar, etkin, bugun,
      ...(this.#sec.kaynaklar.yolCoz === undefined ? {} : { yolCoz: this.#sec.kaynaklar.yolCoz }),
    });
    const { yeniAdayAdedi, yenidenAcilanAdedi } = this.depo.adaylariUygula(cikti.adaylar, simdi);
    this.olay();
    const { acik, ertelenen, elenen, yazildi } = this.depo.sayilar();
    return { sayilar: { acik, ertelenen, elenen, yazildi }, yeniAdayAdedi, yenidenAcilanAdedi };
  }

  kuyruk(p: NetlestirmeKuyrukParams = {}): NetlestirmeKuyrukSonucu {
    const kapsam: NetlestirmeKapsam = p.kapsam ?? 'acik';
    const hedefDurum = kapsam === 'acik' ? 'acik' : kapsam === 'ertelenen' ? 'ertelendi' : 'elendi';
    const bugun = istanbulGunu(this.#saat());
    const gruplar = new Map<string, AdaySatiri[]>();
    for (const a of this.depo.tumAdaylar()) {
      const l = gruplar.get(a.kume) ?? [];
      l.push(a);
      gruplar.set(a.kume, l);
    }
    const kartlar = new Map(this.depo.tumKartlar().map((k) => [k.kume, k]));
    let acik = 0;
    let ertelenen = 0;
    let elenen = 0;
    let yazildi = 0;
    const ogeler: NetlestirmeKuyrukOgesi[] = [];

    for (const [kume, satirlar] of gruplar) {
      const ozet = kumeDurumuHesapla(satirlar);
      if (ozet.durum === 'acik') acik += 1;
      else if (ozet.durum === 'ertelendi') ertelenen += 1;
      else if (ozet.durum === 'elendi') elenen += 1;
      else yazildi += 1;
      if (ozet.durum !== hedefDurum) continue;

      const uyeler = satirlar.map(uyeCoz);
      const kart = kartlar.get(kume);
      const turler = TUR_ONCELIGI.filter((t) => uyeler.some((u) => u.tur === t));
      const bitisler = uyeler.flatMap((u) => (u.kanit.bitisGun === null ? [] : [u.kanit.bitisGun])).sort();
      const enYakinBitis = bitisler[0] ?? null;
      const kalanGun = enYakinBitis === null ? null : gunFarki(enYakinBitis, bugun);
      const showcaseMusteriId = kart?.musteri_id ?? uyeler.find((u) => u.kanit.musteriId !== null)?.kanit.musteriId ?? null;

      ogeler.push({
        kume,
        baslik: baslikSec(uyeler),
        durum: ozet.durum,
        kartDurumu: kart?.durum ?? null,
        siraPuani: kumePuaniHesapla(satirlar.map((s) => s.sira_puani)),
        uyeSayisi: uyeler.length,
        turler,
        yenidenAcildi: ozet.yenidenAcildi,
        yeniKanit: ozet.yeniKanit,
        bekleyenMakbuz: kart?.bekleyen_makbuz === 1,
        elemeNedeni: ozet.elemeNedeni,
        bitisGun: enYakinBitis,
        kalanGun,
        canli: uyeler.some((u) => u.kanit.canli),
        showcaseMusteriId,
      });
    }
    ogeler.sort((a, b) => siraKarsilastir({ siraPuani: a.siraPuani, anahtar: a.kume }, { siraPuani: b.siraPuani, anahtar: b.kume }));
    return {
      gizli: false, kapsam, sayilar: { acik, ertelenen, elenen, yazildi },
      ogeler: ogeler.slice(0, NETLESTIRME_KUYRUK_AZAMI),
      ...(ogeler.length > NETLESTIRME_KUYRUK_AZAMI ? { kirpildi: true } : {}),
    };
  }

  /** Küme kartını döndürür; kart satırı yoksa varsayılan taslakla açıp saklar. */
  kartDetay(kume: string): NetlestirmeKarti {
    const satirlar = this.depo.kumeUyeleri(kume);
    if (satirlar.length === 0) throw new NetlestirmeHatasi('aday_yok', 'Aday küme yok');
    const uyeler = satirlar.map(uyeCoz);
    const baglam = {
      uyeler,
      musteriler: this.#sec.musteriDepo.musteriler(),
      hizmetler: this.#sec.musteriDepo.hizmetler(),
      baglar: this.#sec.bagDepo.hepsi(),
      etkin: this.#sec.kaynaklar.etkin(),
      kasaFqdnleri: this.#sec.kaynaklar.kasaFqdnleri(),
      coolifyIpleri: this.#sec.kaynaklar.coolify().ipler,
    };
    const kartSatiri = this.depo.kartHazirla(kume, uyeler.map((u) => u.anahtar), varsayilanTaslak(baglam), this.#saat());
    const taslak = this.depo.taslakCoz(kartSatiri);
    return {
      kume,
      revizyon: kartSatiri.revizyon,
      durum: kartSatiri.durum,
      uyeler,
      ilgiliOlabilir: this.#ilgiliHesapla(kume, uyeler),
      oneriler: onerileriHesapla(baglam),
      taslak,
      onizleme: this.depo.onizlemeGorunumuCoz(kartSatiri),
      bekleyenMakbuz: kartSatiri.bekleyen_makbuz === 1,
      hata: this.depo.hataCoz(kartSatiri),
      musteriId: kartSatiri.musteri_id,
      dogrulanmaYuzdesi: dogrulanmaYuzdesi(taslak),
      olusturmaAt: kartSatiri.olusturma_at,
      guncellemeAt: kartSatiri.guncelleme_at,
    };
  }

  kart(p: NetlestirmeKumeParams): NetlestirmeKartSonucu {
    return { gizli: false, kart: this.kartDetay(p.kume) };
  }

  taslakKaydet(p: NetlestirmeTaslakKaydetParams): NetlestirmeKartYazimSonucu {
    if (this.depo.kumeUyeleri(p.kume).length === 0) throw new NetlestirmeHatasi('aday_yok', 'Aday küme yok');
    this.depo.taslakKaydet(p.kume, p.revizyon, p.taslak, this.#saat());
    this.olay();
    return { kart: this.kartDetay(p.kume) };
  }

  ertele(p: NetlestirmeKumeParams): NetlestirmeErteleSonucu {
    this.depo.ertele(p.kume, this.#saat());
    this.olay();
    return { kume: p.kume, durum: 'ertelendi' };
  }

  topluEle(p: NetlestirmeTopluEleParams): NetlestirmeTopluEleSonucu {
    const sonuc = this.depo.topluEle(p.kumeler, p.neden, this.#saat());
    if (sonuc.elenenAdayAdedi > 0) this.olay();
    return sonuc;
  }

  geriAl(p: NetlestirmeGeriAlParams): NetlestirmeGeriAlSonucu {
    const sonuc = this.depo.geriAl(p.kumeler, this.#saat());
    if (sonuc.acilanAdayAdedi > 0) this.olay();
    return sonuc;
  }

  /** `netlestirme.guncellendi`: yalnız sayılar; müşteri adı, alan adı, tutar yok. */
  olay(): void {
    if (this.#sec.yazici === undefined) return;
    try {
      const s = this.depo.sayilar();
      this.#sec.yazici.yaz(NetlestirmeGuncellendiOlaySemasi.parse({
        type: 'netlestirme.guncellendi',
        ts: this.#saat(),
        acikAdedi: s.acik,
        ertelenenAdedi: s.ertelenen,
        elenenAdedi: s.elenen,
        yazildiAdedi: s.yazildi,
        bekleyenMakbuzAdedi: s.bekleyenMakbuz,
      }));
    } catch {
      // Olay yazılamazsa ekran sonraki okumada yine günceldir.
    }
  }

  #ilgiliHesapla(kume: string, uyeler: readonly ReturnType<typeof uyeCoz>[]): NetlestirmeIlgili[] {
    const tumKumeler = new Map<string, ReturnType<typeof uyeCoz>[]>();
    for (const a of this.depo.tumAdaylar()) {
      const l = tumKumeler.get(a.kume) ?? [];
      l.push(uyeCoz(a));
      tumKumeler.set(a.kume, l);
    }
    return ilgiliOlabilirHesapla(kume, uyeler, tumKumeler);
  }
}
