// Keşif kompozisyonu: servis + `kesif.*` RPC + 60 sn tik. İlk `ilkTaramaMs` (2 dk) hiçbir şey yapılmaz;
// sonra her tikte yalnız SQL ile vadesi gelen alan aranır (RDAP; RDAP'sız .tr için whois). Aday yoksa sıfır iş.
// Uyarı yüzeyi yalnız ekran ve olaydır; outbox ya da Mac bildirimi yok.
import type { OfisYaml } from '@ofis/contracts';
import { KesifKapisi } from '../ag/kesifKapisi.js';
import { WhoisKapisi } from '../ag/whoisKapisi.js';
import { sistemDnsCozucu, type DnsCozucu } from '../ag/kesifDns.js';
import type { Db } from '../db.js';
import { DnsToplayici } from '../kesif/dnsToplayici.js';
import type { CoolifyKaynagi, ShowcaseKaynagi } from '../kesif/kaynaklar.js';
import { RdapToplayici } from '../kesif/rdap.js';
import type { KesifServisSecenekleri } from '../kesif/servis.js';
import { WhoisToplayici } from '../kesif/whois.js';
import { RDAP_KOK_URLLERI } from '../kesif/rdapKokleri.js';
import { kesifMetotlariKaydet, type KesifKayitSunucusu } from '../kesif/rpc.js';
import { KesifServisi } from '../kesif/servis.js';
import type { OlayYazici } from '../olayYazici.js';
import { zamanlayiciBaslat } from '../zamanlayici/tik.js';
import { KAPANIS_BEKLEME_MS, SurenIsler } from './izlenen.js';
import type { ServisDikisleri } from './tipler.js';

export const KESIF_ILK_TARAMA_MS = 120_000;

export interface KesifKurulumu {
  sunucu: KesifKayitSunucusu;
  db: Db;
  etkin: () => OfisYaml | null;
  yazici: Pick<OlayYazici, 'yaz'>;
  /** Coolify gözlemi (ağsız, son okumadan). */
  coolify: () => readonly CoolifyKaynagi[];
  /**
   * Showcase finans görünümü (ağsız, son anlıktan). Yalnız CRM hedefi tanımlı ve anlık o hedeften tazeyken
   * (`elleYenileGerekli` false) kullanılır; hedef kalkınca ya da değişince eski müşteri alanları sorgulanmaz.
   */
  finansGorunumu?: () => { elleYenileGerekli: boolean; hizmetler: readonly ShowcaseKaynagi[] };
  /** Alan tarandıktan sonra (Onay kutusu fark kartları). */
  gozlemSonrasi?: KesifServisSecenekleri['gozlemSonrasi'];
  dikis: ServisDikisleri;
}

export interface KesifKatmani {
  servis: KesifServisi;
  /** Tiki kurar; durdurucu tiki durdurur ve süren taramayı bekler (dolarsa iptal eder). */
  tikBaslat(): () => Promise<void>;
}

function showcaseHizmetleri(k: KesifKurulumu): readonly ShowcaseKaynagi[] {
  if (k.finansGorunumu === undefined || k.etkin()?.crm?.url === undefined) return [];
  const g = k.finansGorunumu();
  return g.elleYenileGerekli ? [] : g.hizmetler;
}

export function kesifKur(k: KesifKurulumu): KesifKatmani {
  const d = k.dikis.kesif;
  const saat = k.dikis.saat ?? Date.now;
  const suren = new SurenIsler();
  const kapi = new KesifKapisi({
    kokler: RDAP_KOK_URLLERI,
    ...(d?.cozumle === undefined ? {} : { cozumle: d.cozumle }),
    ...(d?.tasiyici === undefined ? {} : { tasiyici: d.tasiyici }),
  });
  // Sistem çözücüsü yalnız ilk DNS sorgusunda kurulur.
  let cozucu: DnsCozucu | undefined = d?.dns;
  const tembelCozucu: DnsCozucu = {
    ns: (ad) => (cozucu ??= sistemDnsCozucu()).ns(ad),
    mx: (ad) => (cozucu ??= sistemDnsCozucu()).mx(ad),
    a: (ad) => (cozucu ??= sistemDnsCozucu()).a(ad),
    aaaa: (ad) => (cozucu ??= sistemDnsCozucu()).aaaa(ad),
    cname: (ad) => (cozucu ??= sistemDnsCozucu()).cname(ad),
  };
  const servis = new KesifServisi({
    db: k.db,
    kaynak: () => ({
      etkin: k.etkin(), coolify: k.coolify(),
      showcase: showcaseHizmetleri(k),
    }),
    sicilToplayicilar: [
      new RdapToplayici({ kapi, saat, ...(d?.bekle === undefined ? {} : { bekle: d.bekle }) }),
      new WhoisToplayici(new WhoisKapisi({
        saat, ...(d?.cozumle === undefined ? {} : { cozumle: d.cozumle }),
        ...(d?.whoisTasiyici === undefined ? {} : { tasiyici: d.whoisTasiyici }), ...(d?.bekle === undefined ? {} : { bekle: d.bekle }),
      })),
    ],
    ...(k.gozlemSonrasi === undefined ? {} : { gozlemSonrasi: k.gozlemSonrasi }),
    dns: new DnsToplayici(tembelCozucu),
    yazici: k.yazici,
    saat,
    arkaPlan: (is) => suren.izle(is),
    sinyal: suren.sinyal,
  });
  kesifMetotlariKaydet(k.sunucu, servis);
  return {
    servis,
    tikBaslat() {
      const baslangic = saat();
      const ilk = d?.ilkTaramaMs ?? KESIF_ILK_TARAMA_MS;
      // Tik taramayı beklemez: durdurucu süren taramayı `suren.kapat` ile keser.
      const durdur = zamanlayiciBaslat({
        saat,
        tik: (t) => {
          if (t.simdi - baslangic < ilk) return;
          servis.tik(t.simdi);
        },
        hata: () => undefined,
      });
      return async () => {
        await durdur();
        await suren.kapat(k.dikis.kapanisBeklemeMs ?? KAPANIS_BEKLEME_MS);
      };
    },
  };
}
