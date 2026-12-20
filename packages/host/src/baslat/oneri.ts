// Onay kutusu kompozisyonu: müşteri bağları (`musteri.bag*`), öneri kartları (`oneri.*`), Coolify envanteri ve
// sinyal tiki. Tik açılıştan `ilkMs` sonra başlar; envanter yalnız panel varken 6 saatte bir, sinyal taraması
// yalnız girdiler değişince çalışır (boş ofis: ağ ve kart yok). Kasa FQDN'i yalnız `faturalar` dikişinden gelir.
// Kursuz TL tahsilat önizlemesi önce kur önbelleğini doldurur; elle kurlu ödendi yazımı yerel kur tablosuna da geçer.
import type { MusteriBagiGosterimi, MusteriBagiTuru, OfisYaml } from '@ofis/contracts';
import { FetchSarmal } from '../ag/fetchSarmal.js';
import type { BakimServisi } from '../bakim/servis.js';
import type { Db } from '../db.js';
import type { EkIsCikarimi } from '../ekis/servis.js';
import type { FiyatKartYazimi } from '../ekis/yazim.js';
import type { FaturaServisi } from '../fatura/servis.js';
import { istanbulGunu } from '../finans/tarih.js';
import { alanAdiNormalize, kayitliAlan } from '../kesif/alanAdi.js';
import type { KurServisi } from '../kur/servis.js';
import type { EnvanterDeposu } from '../github/depo.js';
import type { KesifServisi } from '../kesif/servis.js';
import { musteriBagiMetotlariKaydet, type BagKayitSunucusu } from '../musteri/bagRpc.js';
import { MusteriBagServisi } from '../musteri/bagServis.js';
import type { MusteriServisi } from '../musteri/servis.js';
import type { OlayYazici } from '../olayYazici.js';
import { oneriMetotlariKaydet, type OneriKancalari, type OneriKayitSunucusu } from '../oneri/rpc.js';
import { OneriServisi, type CoolifyGorunumu } from '../oneri/servis.js';
import { OneriUygulayici } from '../oneri/uygula.js';
import type { OrtamlarServisi } from '../ortamlar/coolify/servis.js';
import { CoolifyEnvanteri } from '../ortamlar/coolify/envanter.js';
import { showcaseBagiAl, type OfisYamlBagi } from '../showcase/bag.js';
import type { DefterYazmaIstemcisi } from '../showcase/defterYazma.js';
import type { KasaFaturaKaydi } from '../vade/birlestir.js';
import { zamanlayiciBaslat } from '../zamanlayici/tik.js';
import { iptalliAg, KAPANIS_BEKLEME_MS, SurenIsler } from './izlenen.js';
import type { ServisDikisleri } from './tipler.js';

/** index.ts'ten gelen dış bağlar (müşteri yansıması, defter yazma istemcisi, kasa faturaları). */
export interface OneriDisBaglari {
  musteri: Pick<MusteriServisi, 'depo' | 'esitle'> & Partial<Pick<MusteriServisi, 'yansimaGuncelMi' | 'esitlemeSonrasi' | 'esitleTaze'>>;
  defter: Pick<DefterYazmaIstemcisi, 'hedef' | 'bitis' | 'hizmetGuncelle' | 'changeset'>
    & Partial<Pick<DefterYazmaIstemcisi, 'hizmetEkle' | 'bakimAlacagiAc' | 'odendi' | 'bol'
      | 'faturaTaslak' | 'faturaKesildi' | 'faturaIptal' | 'faturaMuaf' | 'teklifTaslak' | 'teklifTaksit' | 'odemeSil'
      | 'teklifGuncelle'>>;
  /** Kasa açık ve abonelik etkinse fatura anlığı; değilse undefined. */
  faturalar?: () => { faturalar(): readonly KasaFaturaKaydi[] } | undefined;
  /** Netleştirme için GitHub envanteri ve disk/onaylı ofis.yaml bağı. */
  envanterDepo?: Pick<EnvanterDeposu, 'tumRepolar'>;
  yamlBagi?: OfisYamlBagi;
  /** İş Kabul ek iş modunun kapsam çıkarımı (`ekIsCikarimKur`); yoksa yalnız form yolu. */
  ekIsCikarim?: EkIsCikarimi;
}

export interface OneriKurulumu extends OneriDisBaglari {
  sunucu: BagKayitSunucusu & OneriKayitSunucusu;
  db: Db;
  etkin: () => OfisYaml | null;
  yazici: Pick<OlayYazici, 'yaz'>;
  sirOku: (ad: string) => string | null | Promise<string | null>;
  kesif: KesifServisi;
  ortamlar: Pick<OrtamlarServisi, 'coolifyDurumu'>;
  dikis: ServisDikisleri;
  ilkMs: number;
  bakim?: () => BakimServisi | null;
  fatura?: () => FaturaServisi | null;
  fiyat?: () => FiyatKartYazimi | null;
  kur?: () => KurServisi | null;
}

export interface OneriKatmani {
  servis: OneriServisi;
  bag: MusteriBagServisi;
  envanter: CoolifyEnvanteri;
  /** Kart önizleme/uygulama (finans çalışanı da kullanır) ve `oneri.*` RPC kancaları. */
  uygulayici: OneriUygulayici;
  kancalar: OneriKancalari;
  /** 60 sn tik; durdurucu süren envanter okumasını bekler (dolarsa iptal eder). */
  tikBaslat(): () => Promise<void>;
}

/** Etkin kasa faturalarının FQDN'leri (normalize); kasa kilitli ya da okunamazsa boş. */
export function kasaFqdnleri(faturalar: OneriDisBaglari['faturalar']): readonly string[] {
  try {
    const anlik = faturalar?.();
    if (anlik === undefined) return [];
    return [...new Set(anlik.faturalar().flatMap((f) => {
      const n = f.active && f.fqdn != null ? alanAdiNormalize(f.fqdn) : null;
      return n === null ? [] : [n];
    }))].sort();
  } catch {
    return [];
  }
}

/**
 * Kur kancaları: kursuz TL tahsilatında (ödeme günü bugün ya da önce) ödeme gününün bülteni hazırlanır, yeni bülten
 * gelirse bakım kartlarının TL karşılığı yeniden kurulur; uygulanmış elle kur onay anıyla yerelde saklanır.
 */
export function kurKancalari(
  db: Db, kur: () => KurServisi | null, saat: () => number = Date.now, bakim?: () => BakimServisi | null,
): OneriKancalari {
  return {
    onizlemeOncesi: async (p) => {
      const g = p.girdi;
      const k = kur();
      if (k === null || g?.eylem !== 'showcase_odendi' || g.tahsilat?.kurE4 !== null || g.tarih > istanbulGunu(saat())) return;
      const once = k.surum;
      await k.hazirla(g.tarih);
      if (k.surum !== once) bakim?.()?.tara(saat(), true);
    },
    uygulamaSonrasi: (oneriId) => {
      const s = db.get<{ para: string | null; gun: string | null; kur: number | null; onay_at: number | null }>(`SELECT
          json_extract(o.sonuc_json, '$.makbuz.result.payment.currency') AS para,
          json_extract(o.sonuc_json, '$.istek.govde.settlement.fx_rate_date') AS gun,
          json_extract(o.sonuc_json, '$.istek.govde.settlement.fx_rate_e4') AS kur, a.resolved_at AS onay_at
        FROM musteri_oneri o LEFT JOIN approval a ON a.id = o.approval_id
        WHERE o.id = ? AND o.durum = 'uygulandi' AND json_extract(o.sonuc_json, '$.istek.tur') = 'odendi'
          AND json_extract(o.sonuc_json, '$.istek.govde.settlement.fx_source') = 'elle'`, oneriId);
      if (s?.para != null && s.gun != null && s.kur != null) kur()?.elleKaydet(s.para, s.gun, s.kur, s.onay_at ?? saat());
    },
  };
}

function gosterimKur(k: OneriKurulumu, envanter: CoolifyEnvanteri): (tur: MusteriBagiTuru, deger: string) => MusteriBagiGosterimi {
  return (tur, deger) => {
    if (tur === 'proje') return { ad: k.etkin()?.projeler?.[deger] === undefined ? null : deger, canliDurum: null, bitisGun: null };
    if (tur === 'coolify_uygulama') {
      const [panelId, uuid] = deger.split(':');
      const u = k.ortamlar.coolifyDurumu().find((p) => p.panelId === panelId)?.uygulamalar.find((x) => x.uuid === uuid);
      const e = envanter.oku().find((p) => p.panelId === panelId)?.uygulamalar.find((x) => x.uuid === uuid);
      return { ad: (u?.ad ?? e?.ad ?? null)?.slice(0, 300) ?? null, canliDurum: u?.durum ?? null, bitisGun: null };
    }
    if (tur === 'fqdn') {
      const alan = kayitliAlan(deger);
      const bitis = alan === null ? null : k.kesif.depo.sicilOzeti(alan).dogrulanmis?.bitis ?? null;
      const ms = bitis === null ? Number.NaN : Date.parse(bitis);
      return { ad: null, canliDurum: null, bitisGun: Number.isFinite(ms) ? istanbulGunu(ms) : null };
    }
    return { ad: null, canliDurum: null, bitisGun: null };
  };
}

export function oneriKur(k: OneriKurulumu): OneriKatmani {
  const saat = k.dikis.saat ?? Date.now;
  const suren = new SurenIsler();
  const ortak = {
    ...(k.dikis.fetchFn === undefined ? {} : { fetchFn: k.dikis.fetchFn }),
    ...(k.dikis.cozumleFn === undefined ? {} : { cozumleFn: k.dikis.cozumleFn }),
  };
  const envanter = new CoolifyEnvanteri({
    db: k.db, etkin: k.etkin, sirOku: k.sirOku, saat, sinyal: suren.sinyal,
    // Kapanış sinyali süren HTTP isteğine de iletilir.
    fetchSarmalKur: (panel) => iptalliAg(new FetchSarmal({ ...ortak, coolifyPanelleri: [panel], varsayilanTelegram: false }), suren.sinyal),
  });
  const coolify = (): CoolifyGorunumu => ({
    ipler: envanter.bizimIpler(),
    uygulamalar: envanter.oku().flatMap((e) => e.uygulamalar.map((u) => ({
      panelId: e.panelId, uuid: u.uuid, fqdnler: u.fqdnler, repo: u.repo,
    }))),
  });
  const ref: { servis?: OneriServisi } = {};
  const bag = new MusteriBagServisi({
    db: k.db, saat,
    musteriVar: (id) => { const m = k.musteri.depo.musteri(id); return m !== null && m.silindi_at === null; },
    gosterim: gosterimKur(k, envanter),
    degisti: () => { ref.servis?.sinyalTara(); },
  });
  const servis = new OneriServisi({
    db: k.db, bag: bag.depo, kesif: k.kesif.depo, adaylar: () => k.kesif.adaylar(), coolify,
    kasaFqdnleri: () => kasaFqdnleri(k.faturalar), yazici: k.yazici, saat,
    reddedildi: (s) => { k.fiyat?.()?.reddedildi(s); },
  });
  ref.servis = servis;
  const uygulayici = new OneriUygulayici({
    db: k.db, servis, defter: k.defter, bag, saat, esitle: () => { void (k.musteri.esitleTaze?.() ?? k.musteri.esitle()).catch(() => undefined); },
    ...(k.bakim === undefined ? {} : { bakim: k.bakim }),
    ...(k.fatura === undefined ? {} : { fatura: k.fatura }),
    ...(k.fiyat === undefined ? {} : { fiyat: k.fiyat }),
    yansimaHedefi: () => k.musteri.depo.durum().hedef,
    configOzeti: (hedef) => (k.yamlBagi === undefined ? hedef : showcaseBagiAl(k.yamlBagi, hedef)),
  });
  musteriBagiMetotlariKaydet(k.sunucu, bag);
  const kancalar: OneriKancalari = k.kur === undefined ? {} : kurKancalari(k.db, k.kur, saat, k.bakim);
  oneriMetotlariKaydet(k.sunucu, servis, uygulayici, kancalar);
  return {
    servis, bag, envanter, uygulayici, kancalar,
    tikBaslat() {
      const baslangic = saat();
      const durdur = zamanlayiciBaslat({
        saat,
        tik: async (t) => {
          if (t.simdi - baslangic < k.ilkMs) return;
          await suren.izle(() => envanter.tik(t.simdi)).catch(() => false);
          servis.sinyalTara();
        },
        hata: () => undefined,
      });
      // Süren tik envanteri beklerken kapanış sınırı ve iptal aynı anda başlar (tik bitmeden süre işler).
      return async () => {
        const kapanis = suren.kapat(k.dikis.kapanisBeklemeMs ?? KAPANIS_BEKLEME_MS);
        await durdur();
        await kapanis;
      };
    },
  };
}
