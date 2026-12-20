// Takvim servisi (MK1): 15 dk artımlı senkron, kaynak önceliği, Google bağlantı yaşam döngüsü.
// Takvim verisi için AI yolu yoktur: yenileme ve özet yolları sağlayıcı çağırmaz.
import type {
  GoogleBaglanSonucu, OfisYaml, TakvimGorevEkleParams, TakvimGorevGuncelleParams, TakvimGorevSilParams, TakvimGorevSilSonucu,
  TakvimGorevYazimSonucu, TakvimIcerik, TakvimIzinIsteSonucu, TakvimKaynakAyarlaParams, TakvimKaynakDurumu,
  TakvimListeSonucu, TakvimYenileSonucu,
} from '@ofis/contracts';
import { TAKVIM_UFUK_GUN } from '@ofis/contracts';
import { istanbulZamani } from '../../finans/tarih.js';
import type { GoogleApi } from '../../google/api.js';
import { GoogleHatasi, type GoogleOAuth } from '../../google/oauth.js';
import type { GoogleSirDeposu } from '../../google/sirDeposu.js';
import { takvimDeposuKur, type TakvimDeposu } from './depo.js';
import { eventKitAnimsaticiOku, eventKitIzinIste, eventKitTakvimOku, type EventKitCalistirici } from './eventkit.js';
import { googleCekilsinMi, listeSonucu, takvimOzetBlogu } from './gorunum.js';
import { googleGorevSenkron, googleKaynaklariEsitle, googleTakvimSenkron, type SenkronBaglami } from './googleKaynak.js';
import { gorevEkle, gorevGuncelle, gorevSil, varsayilanGorevKaynagi, type GorevYazmaBaglami } from './gorevYazma.js';
import { GUN_MS, istanbulGunBasi, type KaynakKaydi, type TakvimKasaErisimi } from './tipler.js';
import { KasaKilitli } from '../kasa.js';

export const SENKRON_ARALIGI_MS = 15 * 60_000;
type TakvimAyari = NonNullable<NonNullable<OfisYaml['kisisel']>['takvim']>;

export class TakvimKapali extends Error {
  constructor() {
    super('Takvim kullanılamıyor (modül kapalı ya da kasa kilitli)');
    this.name = 'TakvimKapali';
  }
}

export interface TakvimGoogle {
  oauth: GoogleOAuth;
  api: GoogleApi;
  sirlar: GoogleSirDeposu;
}

export interface TakvimServisSecenekleri {
  /** Açık kasanın takvim erişimi; kasa kapalı/kilitliyse null. */
  kasa: () => TakvimKasaErisimi | null;
  ayar: () => TakvimAyari | undefined;
  /** tools/ofis-mac çağırıcısı; yardımcı yoksa undefined. */
  eventKit?: EventKitCalistirici;
  /** S10: EventKit yalnız MeanvalOfis.app (main) bağlıyken çağrılır. */
  macAcikMi: () => boolean;
  google?: TakvimGoogle;
  simdi?: () => number;
  log?: (satir: string) => void;
}

export interface TakvimServisi {
  etkinMi(): boolean;
  yenile(): Promise<TakvimYenileSonucu>;
  liste(gun?: number): TakvimListeSonucu;
  tik(simdi: number): Promise<void>;
  kaynakAyarla(p: TakvimKaynakAyarlaParams): void;
  izinIste(tur: 'takvim' | 'animsatici'): Promise<TakvimIzinIsteSonucu['durum']>;
  googleBaglan(baglantiId?: string): Promise<GoogleBaglanSonucu>;
  googleKaldir(id: string): boolean;
  /** Google Tasks yazımı; önbellek anında güncellenir (Cep Bugün paketi sonraki tikte tazelenir). */
  gorevEkle(p: TakvimGorevEkleParams): Promise<TakvimGorevYazimSonucu>;
  gorevGuncelle(p: TakvimGorevGuncelleParams): Promise<TakvimGorevYazimSonucu>;
  gorevSil(p: TakvimGorevSilParams): Promise<TakvimGorevSilSonucu>;
  /** Telefondan eklenen görevin hedef kaynağı (`@default` listesi); yoksa null. */
  varsayilanGorevKaynagi(): Promise<string | null>;
  /** 09:00 özetinin takvim bloğu (kişisel bölüm); veri yoksa null. */
  ozetBlogu(gun: string, kayitModu: boolean): string | null;
  kapat(): Promise<void>;
}

export function takvimServisiKur(s: TakvimServisSecenekleri): TakvimServisi {
  const simdi = s.simdi ?? Date.now;
  const log = (satir: string) => { try { s.log?.(satir); } catch { /* log hatası akışı bozmaz */ } };
  const ufuk = () => Math.min(s.ayar()?.ufukGun ?? TAKVIM_UFUK_GUN, TAKVIM_UFUK_GUN);
  const varsayilanGorunum = () => s.ayar()?.telegramVarsayilan ?? 'saat';
  let mac: TakvimListeSonucu['mac'] = null;
  let sonYenileme: number | null = null;
  let sonTik: number | null = null;
  let sonMacAcik: boolean | undefined;
  let suren: Promise<TakvimYenileSonucu> | null = null;
  let kapali = false;
  let googleAkisHatasi: TakvimListeSonucu['google']['akisHatasi'];
  const esitlenen = new Map<string, number>();
  const gorevNesli = new Map<string, number>();
  let depoOnbellek: { erisim: TakvimKasaErisimi; depo: TakvimDeposu } | null = null;

  function depo(): TakvimDeposu {
    if (kapali || s.ayar()?.etkin !== true) throw new TakvimKapali();
    const erisim = s.kasa();
    // Modül etkin, kasa kilitli: ayrı neden (panel çözümü doğru gösterir).
    if (erisim === null) throw new KasaKilitli();
    if (depoOnbellek?.erisim !== erisim) depoOnbellek = { erisim, depo: takvimDeposuKur(() => erisim) };
    return depoOnbellek.depo;
  }

  function kaynaklar(d: TakvimDeposu): KaynakKaydi[] {
    const kayitlar = d.kaynaklar();
    if (s.macAcikMi()) return kayitlar;
    return kayitlar.map(k => k.tur === 'eventkit' && k.durum === 'tamam' ? { ...k, durum: 'bekliyor' } : k);
  }

  async function eventKitYenile(d: TakvimDeposu, an: number): Promise<void> {
    if (s.eventKit === undefined || !s.macAcikMi()) return;
    const durumlar: Record<TakvimIcerik, TakvimKaynakDurumu> = { takvim: 'hata', gorev: 'hata' };
    const takvim = await eventKitTakvimOku(s.eventKit, ufuk());
    const gorev = await eventKitAnimsaticiOku(s.eventKit, ufuk());
    for (const [icerik, r] of [['takvim', takvim], ['gorev', gorev]] as const) {
      durumlar[icerik] = r.durum;
      const eskiler = d.kaynaklar().filter(k => k.tur === 'eventkit' && k.icerik === icerik);
      if (r.durum !== 'tamam') {
        for (const k of eskiler) d.durumYaz(k.id, r.durum);
        continue;
      }
      const gorulen = new Set<string>();
      for (const t of r.kaynaklar) {
        const k = d.kaynakBulVeyaEkle({
          tur: 'eventkit', icerik, baglantiId: null, varsayilanGorunum: varsayilanGorunum(),
          veri: { harici: t.id, ad: t.ad, hesap: t.hesap },
        });
        gorulen.add(k.id);
        if (icerik === 'takvim') d.olaylariDegistir(k.id, takvim.kaynaklar.find(x => x.id === t.id)?.kayitlar ?? []);
        else d.gorevleriDegistir(k.id, gorev.kaynaklar.find(x => x.id === t.id)?.kayitlar ?? []);
        d.durumYaz(k.id, 'tamam', an);
      }
      for (const k of eskiler) if (!gorulen.has(k.id)) d.kaynakSil(k.id);
    }
    mac = { takvim: durumlar.takvim, animsatici: durumlar.gorev };
    if (takvim.durum !== 'tamam') log(`takvim: Mac Takvim ${takvim.durum}`);
  }

  async function googleYenile(d: TakvimDeposu, an: number): Promise<void> {
    const g = s.google;
    if (g === undefined) return;
    const b: SenkronBaglami = { api: g.api, depo: d, simdi: an, ufukGun: ufuk(), gorevNesli: id => gorevNesli.get(id) ?? 0 };
    for (const baglanti of d.baglantilar()) {
      if (baglanti.durum !== 'bagli') continue;
      const kendi = () => d.kaynaklar().filter(k => k.baglantiId === baglanti.id);
      try {
        const son = esitlenen.get(baglanti.id);
        if (son === undefined || an - son >= GUN_MS || kendi().length === 0) {
          await googleKaynaklariEsitle(b, baglanti.id, varsayilanGorunum());
          esitlenen.set(baglanti.id, an);
        }
        for (const k of kendi()) {
          if (!googleCekilsinMi(k, kaynaklar(d), an)) continue;
          try {
            await (k.icerik === 'takvim' ? googleTakvimSenkron(b, k) : googleGorevSenkron(b, k));
            d.durumYaz(k.id, 'tamam', an);
          } catch (hata) {
            if (hata instanceof GoogleHatasi && hata.kod === 'yeniden_baglan') throw hata;
            d.durumYaz(k.id, 'hata');
          }
        }
        yazmaKapsaminiKaydet(d, baglanti.id);
      } catch (hata) {
        const yeniden = hata instanceof GoogleHatasi && hata.kod === 'yeniden_baglan';
        if (yeniden) {
          d.baglantiDurum(baglanti.id, 'yeniden_baglan');
          g.oauth.unut(baglanti.id);
        }
        for (const k of kendi()) d.durumYaz(k.id, yeniden ? 'yeniden_baglan' : 'hata');
        log(`takvim: Google ${yeniden ? 'yeniden bağlanmalı' : 'okunamadı'}`);
      }
    }
  }

  async function yenileIc(): Promise<TakvimYenileSonucu> {
    const d = depo();
    const an = simdi();
    await eventKitYenile(d, an);
    await googleYenile(d, an);
    sonYenileme = an;
    const sonuc = liste();
    return { kaynaklar: sonuc.kaynaklar.map(k => ({ id: k.id, durum: k.durum })), eski: sonuc.eski };
  }

  function googleDurumu(d: TakvimDeposu): TakvimListeSonucu['google'] {
    return {
      istemci: s.google?.oauth.istemciHazirMi() === true ? 'hazir' : 'yok',
      akis: s.google?.oauth.akisBekliyorMu() === true ? 'bekliyor' : 'yok',
      ...(googleAkisHatasi === undefined ? {} : { akisHatasi: googleAkisHatasi }),
      baglantilar: d.baglantilar(),
    };
  }

  function liste(gun = TAKVIM_UFUK_GUN): TakvimListeSonucu {
    const d = depo();
    const an = simdi();
    const bas = istanbulGunBasi(istanbulZamani(an).gun);
    return listeSonucu({
      kaynaklar: kaynaklar(d), olaylar: d.olaylar(bas, bas + Math.min(gun, ufuk()) * GUN_MS), gorevler: d.gorevler(),
      simdi: an, sonYenileme, mac, google: googleDurumu(d),
    });
  }

  /** Yazım önbelleğe dokununca kaynağın nesli artar; o sırada süren senkronun görev sonucu atılır. */
  async function gorevYazimi<T>(is: (b: GorevYazmaBaglami) => Promise<T>): Promise<T> {
    const g = s.google;
    if (g === undefined) throw new GoogleHatasi('istemci_yok');
    const dokundu = (kaynakId: string) => { gorevNesli.set(kaynakId, (gorevNesli.get(kaynakId) ?? 0) + 1); };
    return is({ depo: depo(), api: g.api, simdi: simdi(), dokundu });
  }

  /** Son jeton yanıtının kapsamı biliniyorsa bağlantının yazma izni kalıcı yazılır. */
  function yazmaKapsaminiKaydet(d: TakvimDeposu, baglantiId: string): void {
    const yazma = s.google?.oauth.yazmaKapsami(baglantiId);
    if (yazma !== undefined) d.baglantiYazmaYaz(baglantiId, yazma);
  }

  function yenile(): Promise<TakvimYenileSonucu> {
    suren ??= yenileIc().finally(() => { suren = null; });
    return suren;
  }

  return {
    etkinMi: () => !kapali && s.ayar()?.etkin === true && s.kasa() !== null,
    yenile,
    liste,
    async tik(an) {
      if (kapali || s.ayar()?.etkin !== true || s.kasa() === null) { sonTik = null; return; }
      const macAcik = s.macAcikMi();
      if (sonMacAcik === macAcik && sonTik !== null && an - sonTik < SENKRON_ARALIGI_MS && an >= sonTik) return;
      sonMacAcik = macAcik;
      sonTik = an;
      await yenile().catch(() => log('takvim: yenileme başarısız'));
    },
    kaynakAyarla: p => depo().ayarla(p),
    async izinIste(tur) {
      depo();
      if (s.eventKit === undefined) return 'hata';
      if (!s.macAcikMi()) return 'uygulama_kapali';
      const durum = await eventKitIzinIste(s.eventKit, tur);
      if (durum === 'tamam') void yenile().catch(() => undefined);
      return durum;
    },
    async googleBaglan(baglantiId) {
      const g = s.google;
      if (g === undefined) throw new GoogleHatasi('istemci_yok');
      const d = depo();
      const hesap = baglantiId === undefined ? undefined : d.baglantiHesabi(baglantiId);
      if (baglantiId !== undefined && hesap === undefined) {
        if (!d.baglantilar().some(b => b.id === baglantiId)) throw new GoogleHatasi('baglanti_yok');
        throw new GoogleHatasi('hesap_bilinmiyor');
      }
      googleAkisHatasi = undefined;
      let yeniHesap: string | undefined;
      const akis = await g.oauth.baslat(async jeton => {
        yeniHesap = await g.api.birincilTakvimKimligi(jeton);
        if (hesap !== undefined && yeniHesap !== hesap) throw new GoogleHatasi('hesap_eslesmedi');
        await suren;
        const guncelDepo = depo();
        if (guncelDepo !== d || (baglantiId !== undefined && guncelDepo.baglantiHesabi(baglantiId) !== hesap)) {
          throw new GoogleHatasi('baglanti_yok');
        }
        return baglantiId;
      });
      akis.tamamlandi.then((id) => {
        try {
          const guncelDepo = depo();
          if (guncelDepo !== d) throw new TakvimKapali();
          if (baglantiId === undefined) d.baglantiEkle(id, simdi(), yeniHesap);
          else if (!d.baglantiDurum(id, 'bagli')) throw new GoogleHatasi('baglanti_yok');
          yazmaKapsaminiKaydet(d, id);
        } catch {
          if (baglantiId === undefined) {
            g.oauth.unut(id);
            try { g.sirlar.jetonSil(id); } catch { log('takvim: yetim Google jetonu silinemedi'); }
          }
          googleAkisHatasi = 'akis';
          return;
        }
        googleAkisHatasi = undefined;
        esitlenen.delete(id);
        log('takvim: Google bağlandı');
        void yenile().catch(() => undefined);
      }, (hata: unknown) => {
        if (!g.oauth.akisBekliyorMu()) {
          googleAkisHatasi = hata instanceof GoogleHatasi && hata.kod === 'hesap_eslesmedi' ? hata.kod : 'akis';
        }
        log('takvim: Google onay akışı tamamlanmadı');
      });
      return { url: akis.url, sonaErme: akis.sonaErme };
    },
    googleKaldir(id) {
      // Önce süren yenileme kesilir ve jeton silinir; jeton silinemezse kayıt kalır ve kaldırma yeniden
      // denenebilir (kusur 34: önce kaydı silmek Keychain'de yetim jeton bırakıyordu).
      s.google?.oauth.kaldir(id);
      s.google?.sirlar.jetonSil(id);
      const kaldirildi = depo().baglantiSil(id);
      esitlenen.delete(id);
      return kaldirildi;
    },
    gorevEkle: p => gorevYazimi(b => gorevEkle(b, p)),
    gorevGuncelle: p => gorevYazimi(b => gorevGuncelle(b, p)),
    gorevSil: p => gorevYazimi(b => gorevSil(b, p)),
    varsayilanGorevKaynagi: () => gorevYazimi(b => varsayilanGorevKaynagi(b)),
    ozetBlogu(gun, kayitModu) {
      if (kapali || s.ayar()?.etkin !== true || s.kasa() === null) return null;
      const d = depo();
      const bas = istanbulGunBasi(gun);
      return takvimOzetBlogu({ kaynaklar: kaynaklar(d), olaylar: d.olaylar(bas, bas + GUN_MS), gun, simdi: simdi(), kayitModu });
    },
    async kapat() {
      kapali = true;
      s.google?.oauth.kapat();
      await suren?.catch(() => undefined);
      depoOnbellek = null;
    },
  };
}
