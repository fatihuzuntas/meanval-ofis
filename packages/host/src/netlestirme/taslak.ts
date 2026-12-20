// Netleştirme varsayılan taslak kurucusu ve doğrulanma yüzdesi (saf). Model çağrısı yok.
// İlişki varsayılanları: kendi kurumu (ofis.yaml, Meanval dışı) → `ic_marka`; ortak repo → yalnız öneri
// (`oneriler.iliski = 'ortak_uzerinden'`, taslakta null, kullanıcıya sorulur). Sahiplik alanları kullanıcı
// onaylamadan `bilinmiyor` / `dogrulanacak` kalır (mevcut Showcase satırındaki değerler korunur).
import {
  MUSTERI_FINANSI_KURUMU, type HesapSahibi, type HizmetTuru, type MusteriIliskisi, type NetlestirmeBagTaslagi,
  type NetlestirmeBitisKaynagi, type NetlestirmeOneriler, type NetlestirmeTaslak, type NetlestirmeUye,
  type NetlestirmeVarlikTaslagi, type Odeyen, type OfisYaml, type ParaBirimi, type YansitmaKipi,
} from '@ofis/contracts';
import type { HizmetYansimaSatiri, MusteriYansimaSatiri } from '../musteri/depo.js';
import type { BagSatiri } from '../musteri/bagDepo.js';
import { bulutMu } from '../oneri/sahiplikSinyali.js';
import { bizAyriMi } from './onizleme.js';

export interface TaslakBaglami {
  uyeler: readonly NetlestirmeUye[];
  musteriler: readonly MusteriYansimaSatiri[];
  hizmetler: readonly HizmetYansimaSatiri[];
  baglar: readonly BagSatiri[];
  etkin: OfisYaml | null;
  kasaFqdnleri: readonly string[];
  coolifyIpleri: ReadonlySet<string>;
}

const SAHIPLIK: readonly HesapSahibi[] = ['biz', 'musteri', 'bilinmiyor'];
const YANSITMA: readonly YansitmaKipi[] = ['ayri', 'bakima_dahil', 'yok', 'dogrulanacak'];
const PARA: readonly ParaBirimi[] = ['TRY', 'USD', 'EUR'];
const BITIS_KAYNAGI: readonly NetlestirmeBitisKaynagi[] = ['elle', 'rdap', 'whois', 'panel', 'fatura'];
const HIZMET_TURU: readonly HizmetTuru[] = [
  'alan_adi', 'sunucu', 'hosting', 'mail', 'sms', 'reklam', 'bakim', 'uygulama', 'diger',
];

const secim = <T extends string>(d: string | null, liste: readonly T[], yedek: T): T =>
  liste.find((x) => x === d) ?? yedek;

/** Kendi kurumu: ofis.yaml'da Meanval dışı bir kuruma bağlı proje (örn. atlas, selvi). */
function kendiKurumuMu(uyeler: readonly NetlestirmeUye[], etkin: OfisYaml | null): boolean {
  if (etkin === null) return false;
  return uyeler.some((u) => {
    const k = u.kanit.kurumId;
    return k !== null && k !== MUSTERI_FINANSI_KURUMU && Object.hasOwn(etkin.kurumlar, k);
  });
}

export function onerileriHesapla(b: TaslakBaglami): NetlestirmeOneriler {
  const ortak = b.uyeler.some((u) => u.kanit.ortakRepo);
  const kendi = kendiKurumuMu(b.uyeler, b.etkin);
  const kasaKume = new Set(b.kasaFqdnleri.map((f) => f.toLowerCase().replace(/\.$/, '')));
  const kasaEslesen = [...new Set(b.uyeler.flatMap((u) => u.kanit.fqdnler.filter((f) => kasaKume.has(f))))].sort();
  const coolifyBizimSunucu = b.uyeler.some((u) =>
    u.kanit.canli || u.kanit.aKayitlari.some((ip) => b.coolifyIpleri.has(ip)));
  const bulutBarindirma = !coolifyBizimSunucu && b.uyeler.some((u) =>
    u.kanit.aKayitlari.length > 0 && bulutMu({ a: u.kanit.aKayitlari, cname: null }));
  const iliski: MusteriIliskisi | null = kendi ? 'ic_marka' : ortak ? 'ortak_uzerinden' : null;
  return { iliski, kasaFaturaFqdnleri: kasaEslesen.slice(0, 32), coolifyBizimSunucu, bulutBarindirma };
}

export function varsayilanTaslak(b: TaslakBaglami): NetlestirmeTaslak {
  const musteriIdleri = [...new Set(b.uyeler.flatMap((u) => (u.kanit.musteriId === null ? [] : [u.kanit.musteriId])))];
  const tekMusteriId = musteriIdleri.length === 1 ? (musteriIdleri[0] ?? null) : null;
  const musteri = tekMusteriId === null
    ? null
    : b.musteriler.find((m) => m.id === tekMusteriId && m.silindi_at === null) ?? null;

  const kendi = kendiKurumuMu(b.uyeler, b.etkin);
  const mevcutIliski = musteri?.iliski === 'dogrudan' || musteri?.iliski === 'ortak_uzerinden' || musteri?.iliski === 'ic_marka'
    ? musteri.iliski : null;
  // Ortak repo otomatik yazılmaz (yalnız öneri); kendi kurumu `ic_marka` varsayılır.
  const iliski: MusteriIliskisi | null = mevcutIliski ?? (kendi ? 'ic_marka' : null);

  const etkinHizmetler = b.hizmetler.filter((h) => h.silindi_at === null && h.aktif === 1);
  const musteriHizmetleri = musteri === null ? [] : etkinHizmetler.filter((h) => h.musteri_id === musteri.id);
  const canli = b.uyeler.some((u) => u.kanit.canli) || musteriHizmetleri.length > 0;

  const varliklar: NetlestirmeVarlikTaslagi[] = [];
  for (const u of b.uyeler) {
    if (u.tur === 'fqdn') {
      const alan = u.anahtar.slice('fqdn:'.length);
      const mevcut = etkinHizmetler.find((h) => h.tur === 'alan_adi' && h.tanimlayici === alan) ?? null;
      const kayitKorunur = mevcut !== null && bizAyriMi(mevcut.odeyen, mevcut.yansitma);
      varliklar.push({
        uye: u.anahtar,
        dahil: true,
        mevcutHizmetId: mevcut?.id ?? null,
        hizmet: {
          tur: 'alan_adi',
          etiket: (mevcut?.etiket ?? alan).slice(0, 300),
          saglayici: (mevcut?.saglayici ?? u.kanit.kayitSirketi)?.slice(0, 200) ?? null,
          tanimlayici: alan,
          // Bizim ödeyip ayrı yansıttığımız kalemde gözlem yalnız kanıttır (kartta üyede görünür); kayıt korunur.
          bitisGun: (kayitKorunur ? null : u.kanit.bitisGun) ?? mevcut?.donem_bitis ?? null,
          bitisKaynagi: (kayitKorunur ? null : u.kanit.bitisKaynagi)
            ?? (mevcut?.bitis_kaynagi ? secim(mevcut.bitis_kaynagi, BITIS_KAYNAGI, 'elle') : null),
          hesapSahibi: mevcut === null ? 'bilinmiyor' : secim(mevcut.hesap_sahibi, SAHIPLIK, 'bilinmiyor'),
          odeyen: mevcut === null ? 'bilinmiyor' : secim(mevcut.odeyen, SAHIPLIK, 'bilinmiyor') as Odeyen,
          yansitma: mevcut === null ? 'dogrulanacak' : secim(mevcut.yansitma, YANSITMA, 'dogrulanacak'),
          tutarKurus: mevcut?.tutar_kurus ?? null,
          paraBirimi: mevcut === null ? 'TRY' : secim(mevcut.para_birimi, PARA, 'TRY'),
        },
      });
    } else if (u.tur === 'coolify') {
      varliklar.push({
        uye: u.anahtar,
        dahil: false,
        mevcutHizmetId: null,
        hizmet: {
          tur: secim('uygulama', HIZMET_TURU, 'uygulama'),
          etiket: (u.kanit.etiket ?? u.kanit.uygulamaUuid ?? 'Uygulama').slice(0, 300),
          saglayici: 'Coolify',
          tanimlayici: null,
          bitisGun: null,
          bitisKaynagi: null,
          hesapSahibi: 'bilinmiyor',
          odeyen: 'bilinmiyor',
          yansitma: 'dogrulanacak',
          tutarKurus: null,
          paraBirimi: 'TRY',
        },
      });
    }
  }

  // Yerel bağ adayları: onaylı olanlar hariç, tekilleştirilmiş.
  const onayliSet = new Set(b.baglar
    .filter((x) => x.durum === 'onayli' && (musteri === null || x.musteri_id === musteri.id))
    .map((x) => `${x.tur}:${x.deger}`));
  const baglar: NetlestirmeBagTaslagi[] = [];
  const gorulenBag = new Set<string>();
  const bagEkle = (tur: NetlestirmeBagTaslagi['tur'], deger: string | null): void => {
    if (deger === null || deger === '') return;
    const anahtar = `${tur}:${deger}`;
    if (gorulenBag.has(anahtar) || onayliSet.has(anahtar) || baglar.length >= 100) return;
    gorulenBag.add(anahtar);
    baglar.push({ tur, deger, dahil: true });
  };
  for (const u of b.uyeler) {
    if (u.tur === 'repo' && u.kanit.repo !== null) bagEkle('repo', u.kanit.repo);
    if (u.tur === 'fqdn') bagEkle('fqdn', u.anahtar.slice('fqdn:'.length));
    if (u.tur === 'coolify' && u.kanit.panelId !== null && u.kanit.uygulamaUuid !== null) {
      bagEkle('coolify_uygulama', `${u.kanit.panelId}:${u.kanit.uygulamaUuid}`);
    }
    if (u.tur === 'klasor' && u.kanit.yerelYol !== null) bagEkle('klasor', u.kanit.yerelYol);
    if (u.kanit.projeId !== null) bagEkle('proje', u.kanit.projeId);
  }

  return {
    kimin: musteri === null ? null : { mod: 'mevcut', musteriId: musteri.id },
    iliski,
    isDurumu: canli ? 'canli' : 'bilmiyorum',
    varliklar: varliklar.slice(0, 50),
    baglar,
    sonraSor: [],
    not: '',
  };
}

/** Yalnız Showcase'e yazılan alanlardan doğrulanma yüzdesi (0..100); `sonraSor` ve `not` sayılmaz. */
export function dogrulanmaYuzdesi(taslak: NetlestirmeTaslak): number {
  let toplam = 2; // kimin + iliski
  let dolu = (taslak.kimin !== null ? 1 : 0) + (taslak.iliski !== null ? 1 : 0);
  for (const v of taslak.varliklar) {
    if (!v.dahil || v.hizmet === null) continue;
    toplam += 4; // bitisGun + hesapSahibi + odeyen + yansitma
    if (v.hizmet.bitisGun !== null) dolu += 1;
    if (v.hizmet.hesapSahibi !== 'bilinmiyor') dolu += 1;
    if (v.hizmet.odeyen !== 'bilinmiyor') dolu += 1;
    if (v.hizmet.yansitma !== 'dogrulanacak') dolu += 1;
  }
  return Math.round((dolu / toplam) * 100);
}
