// Meanval Cep host köprüsü (mobil-uygulama §2-§4, §8, §11): röleye WSS, eşleme, zarf, işler/onaylar/Bugün/push planı,
// mobil.* RPC. `mobil.etkin` kapalıyken ağ yok; model yalnız GM yolunda (iş planı, Mac-önce soru: soru.ts).
import {
  roleKoku, roleUrlGecerliMi, type FinansGorunumu, type GorevIptalParams, type GorevIptalSonucu, type GorevYonlendirParams,
  type GorevYonlendirSonucu, type MobilDurumSonucu, type OfisYaml,
} from '@ofis/contracts';
import { kanonik, type IstemciCercevesi, type MacYuk, type RoleCercevesi } from '@ofis/mobil-protokol';
import type { WsFabrikasi } from '../ag/wsSarmal.js';
import { KeychainSirYazici, type SirYazici } from '../baglanti/sirYazici.js';
import type { CalistirServisi } from '../calistir/servis.js';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import type { KalkanServisi } from '../kalkan/servis.js';
import type { HatirlatmaServisi } from '../kisisel/hatirlatma/bildirim.js';
import type { Kasa } from '../kisisel/kasa.js';
import type { NotlarServisi } from '../kisisel/notlar/servis.js';
import type { TakvimServisi } from '../kisisel/takvim/servis.js';
import type { OlayYazici } from '../olayYazici.js';
import type { GmRouter } from '../orkestrasyon/router.js';
import type { RutinServisi } from '../rutinler/servis.js';
import type { CoolifyKartlari } from '../telegram/onayKoprusu.js';
import type { TerminalIsKapisi } from '../terminal/isGirisi.js';
import type { TerminalMobilKaynagi } from '../terminal/mobilDurum.js';
import { birlestir } from '../vade/birlestir.js';
import { zamanlayiciBaslat, type Tik } from '../zamanlayici/tik.js';
import { macAnahtarDeposuKur } from './anahtarlar.js';
import { gorunumSuzgeci, kayitModuYuku, kimlikCeviriciKur, ortamOzetiUret, projeListesiUret, revizyonSayaci } from './anliklar.js';
import { gercekZamanlayici, RoleBaglantisi, type Zamanlayici } from './baglanti.js';
import { BugunKaynagi } from './bugun.js';
import { CoolifyNobeti, type CoolifyNobetPaneli } from './coolifyNobeti.js';
import { dagiticiKur } from './dagit.js';
import { MobilDepo } from './depo.js';
import { EslemeYoneticisi, MobilHatasi } from './esleme.js';
import { GelenIsleyici, KURTARILABILIR, type GidenSonuc } from './gelen.js';
import { GidenKutusu } from './giden.js';
import { isDurdur } from './isDurdur.js';
import { IsKoprusu, type IsKoprusuSecenekleri } from './isler.js';
import { kotaGondericiKur } from './kotaOzeti.js';
import { MasaIsleri } from './masaIsleri.js';
import { MobilOnaylar } from './onaylar.js';
import { bitisMetni, pushKur } from './pushKur.js';
import { MacSoru } from './soru.js';
import { mobilMetotlariKaydet, type MobilKayitSunucusu } from './rpc.js';
import { UyanisKuyrugu } from './uyanisKuyrugu.js';
import { yoneticiKopruKur, type MobilYoneticiKaynagi } from './yonetici.js';

type SirOku = (ad: string) => string | null | Promise<string | null>;

export interface MobilKopruKurulumu {
  db: Db;
  sunucu: MobilKayitSunucusu;
  yazici: Pick<OlayYazici, 'abone' | 'sonOlayId'>;
  kayitModu: KayitModu;
  etkin: () => OfisYaml | null;
  sirOku: SirOku;
  dikis: { sirYazici?: SirYazici; mobil?: { wsFabrikasi?: WsFabrikasi }; saat?: () => number };
  yollar: { gelistirme: boolean; veri?: string };
  hatirlatma: { servis: Pick<HatirlatmaServisi, 'yanitla' | 'macKapat'> } | null;
  kasa: { al(): Kasa | null };
  kisiselMk: { notlar: NotlarServisi; takvim: TakvimServisi } | null;
  gm: Pick<GmRouter, 'planla' | 'onayla'> & Partial<Pick<GmRouter, 'soruKapisi' | 'soruYanitla'>>;
  orkestra?: {
    yanitla: NonNullable<IsKoprusuSecenekleri['yanitla']>; ekler?: NonNullable<IsKoprusuSecenekleri['ekler']>;
    iptal?: (p: GorevIptalParams) => GorevIptalSonucu | Promise<GorevIptalSonucu>;
    yonlendir?: (p: GorevYonlendirParams) => Promise<GorevYonlendirSonucu>;
  };
  calistir: Pick<CalistirServisi, 'profiller' | 'baslat' | 'uzaktanHazirlik' | 'uzaktanIstekler'>;
  kalkan: Pick<KalkanServisi, 'onayCoz'>;
  m5: { ortamlar: { coolifyDurumu(): readonly CoolifyNobetPaneli[] }; coolifyYazma?: CoolifyKartlari };
  tg: { pinKilidi: { denetle(): unknown } };
  showcase: { finans: { gorunumAl(): FinansGorunumu } };
  hesapRutin: { rutin: Pick<RutinServisi, 'liste'> };
  log: (satir: string) => void;
  saat?: () => number;
  terminal?: TerminalMobilKaynagi & TerminalIsKapisi;
  yonetici?: MobilYoneticiKaynagi;
  /** Test: elle ilerletilen zamanlayıcı ve geri çekilme rastgelesi. */
  zamanlayici?: Zamanlayici;
  rastgele?: () => number;
}

export interface MobilKopru {
  /** Arka plan (60 sn tik, olay aboneliği); durdurucu döner. */
  baslat(): () => Promise<void>;
  durum(): Promise<MobilDurumSonucu>;
  tik(d: Tik): Promise<void>;
  /** Test/kapanış: süren gelen, giden ve boşaltma işlerinin bitmesi. */
  bekle(): Promise<void>;
  readonly baglanti: RoleBaglantisi;
  readonly depo: MobilDepo;
  /** Masaüstü not yazımı: canlıysa push planı sıralı yeniden hazırlanır (aynı plan gönderilmez). */
  pushYenile(): void;
}

const ONAY_GECIKME_MS = 500;
const ONAY_YENILEME_MS = 5 * 60_000;

export function mobilKopruKur(k: MobilKopruKurulumu): MobilKopru {
  const saat = k.saat ?? k.dikis.saat ?? Date.now;
  const z = k.zamanlayici ?? gercekZamanlayici;
  const depo = new MobilDepo(k.db);
  const mobil = (): NonNullable<OfisYaml['mobil']> | null => { const m = k.etkin()?.mobil; return m?.etkin === true ? m : null; };
  const hedef = (): string | null => { const m = mobil(); return m !== null && roleUrlGecerliMi(m.roleUrl) ? roleKoku(m.roleUrl) : null; };
  const isTtlSaat = (): number => mobil()?.isTtlSaat ?? 72;
  const anahtarlar = macAnahtarDeposuKur({
    sirOku: k.sirOku, sirYazici: () => k.dikis.sirYazici ?? new KeychainSirYazici({ gelistirme: k.yollar.gelistirme }),
  });
  const kimlik = kimlikCeviriciKur(k.kayitModu);
  const rev = revizyonSayaci(saat);
  const cihaz = () => depo.etkinCihaz();
  /** Röle geçici hatayla reddetti: giden kutusu sonraki tikte yeniden gönderilir. */
  let gidenYeniden = false;
  const baglanti: RoleBaglantisi = new RoleBaglantisi({
    hedef, anahtarlar: () => anahtarlar.oku(), saat, zamanlayici: z, log: k.log,
    ...(k.dikis.mobil?.wsFabrikasi === undefined ? {} : { fabrika: k.dikis.mobil.wsFabrikasi }),
    ...(k.rastgele === undefined ? {} : { rastgele: k.rastgele }),
    hazir: () => canliyaGec(),
    cerceve: (c) => (c.t === 'soru.sor' || c.t === 'soru.iptal' ? soru.cerceve(c) : cerceve(c)),
    iptalKapanisi: () => { depo.cihazIptal(saat()); k.log('mobil köprü: röle cihazı iptal etti'); },
  });
  const gonder = (c: IstemciCercevesi): boolean => baglanti.gonder(c);
  const soru = new MacSoru({ gm: () => k.gm, kayitModu: k.kayitModu, gonder, saat, log: k.log });
  const uyanis = new UyanisKuyrugu({ gonder, zamanlayici: z, log: k.log });
  const giden = new GidenKutusu({ depo, anahtarlar: () => anahtarlar.oku(), cihaz, gonder, bagliMi: () => baglanti.bagli, saat, log: k.log });
  const yuk = (y: MacYuk): Promise<string | null> => giden.yukGonder(y);
  const onaylar = new MobilOnaylar({
    db: k.db, etkin: k.etkin, kayitModu: k.kayitModu, kimlik, saat, log: k.log,
    servisler: () => ({ gm: k.gm, calistir: k.calistir, kalkan: k.kalkan, ...(k.m5.coolifyYazma === undefined ? {} : { coolify: k.m5.coolifyYazma }) }),
    pinOzetiOku: () => k.sirOku('ofis.telegram.pin'), kilitlendi: () => { k.tg.pinKilidi.denetle(); },
  });
  const bugun = new BugunKaynagi({
    depo, kasa: () => k.kasa.al(), etkin: k.etkin, kayitModu: k.kayitModu, kimlik, saat,
    hatirlatma: () => k.hatirlatma?.servis ?? null, notlar: () => k.kisiselMk?.notlar ?? null,
    takvim: () => k.kisiselMk?.takvim ?? null, rutin: () => k.hesapRutin.rutin,
    vadeler: () => {
      const kasa = k.kasa.al();
      const acik = kasa?.durum === 'acik' && k.etkin()?.abonelik?.etkin === true;
      return birlestir({
        finans: k.showcase.finans.gorunumAl(), simdiMs: saat(),
        ...(acik ? { faturalar: kasa.abonelik().faturalar(), baglar: kasa.abonelik().baglar() } : {}),
      }).kalemler;
    },
  });
  const { push, pushIzni } = pushKur({
    gonder, saat, log: k.log, anahtarlar: () => anahtarlar.oku(), mobil, etkin: k.etkin, kasa: k.kasa, kisiselMk: k.kisiselMk, bugun, depo, cihaz,
    kabul: async () => { const s = await baglanti.bariyer(); return s.tamam && s.hatalar.length === 0; },
  });
  const isler = new IsKoprusu({
    db: k.db, depo, gm: () => k.gm, kayitModu: k.kayitModu, kimlik, gonder: yuk, zamanlayici: z, saat, log: k.log, yanitla: k.orkestra?.yanitla.bind(k.orkestra) ?? null, ekler: k.orkestra?.ekler ?? null,
    yetkili: (b) => onaylar.oturumGecerli(b.cihazId),
    // Kilit ekranında görünür: gövde her zaman nötr, prompt metni yok.
    bitisBildir: async (b) => {
      if (!pushIzni('is')) return;
      await push.simdi(cihaz(), { anahtar: b.tur > 1 ? `is|${b.gorevId}|${b.tur}` : `is|${b.gorevId}`, tur: 'is', ...bitisMetni(b.durum), etiket: `is-${b.gorevId.slice(0, 40)}` });
    },
  });
  const masa = new MasaIsleri({
    db: k.db, depo, kayitModu: k.kayitModu, kimlik, isTtlSaat, rev, saat, gonder: yuk, cihazId: () => cihaz()?.id ?? null,
    bagli: () => baglanti.bagli, pushIzni, push: (d, g) => push.simdi(cihaz(), d, g),
    yanitla: k.orkestra?.yanitla.bind(k.orkestra) ?? null, ekler: k.orkestra?.ekler ?? null, zamanlayici: z, log: k.log,
    ...(k.terminal === undefined ? {} : { terminal: k.terminal }),
  });
  const kotaGonder = kotaGondericiKur({ db: k.db, etkin: k.etkin, kayitModu: k.kayitModu, rev, saat, yuk, cihazId: () => cihaz()?.id ?? null, log: k.log });
  const yonetici = k.yonetici === undefined ? undefined : yoneticiKopruKur({
    ...k.yonetici, kayitModu: k.kayitModu, rev, saat, yuk, cihaz, bagli: () => baglanti.bagli, pushIzni,
    push: (d, g) => push.simdi(cihaz(), d, g), log: k.log, ...(k.yollar.veri === undefined ? {} : { veriDizini: k.yollar.veri }),
  });
  const esleme = new EslemeYoneticisi({
    depo, anahtarlar: () => anahtarlar.oku(), roleUrl: hedef, gonder, bagliMi: () => baglanti.bagli, saat, log: k.log,
    bariyer: () => baglanti.bariyer(),
    // Yeni cihaz eskisinin PIN oturumunu devralmaz.
    eslendi: () => { push.sifirla(); onaylar.oturumKapat(); },
  });

  const sonucGonder = async (islemId: string, s: GidenSonuc): Promise<void> => {
    await yuk({
      tur: 'islem.sonuc', modRev: k.kayitModu.rev, islemId, durum: s.durum,
      ...(s.kod === undefined ? {} : { kod: s.kod }), ...(s.mesaj === undefined ? {} : { mesaj: s.mesaj.slice(0, 500) }),
      ...(s.gorevId === undefined ? {} : { gorevId: s.gorevId }), ...(s.oturum === undefined ? {} : { oturum: s.oturum }),
    });
  };

  let sonBugunIzi: string | null = null;
  /** Uyanış sürerken Bugün paketi gitmez (kuyruktaki eylem/esitle.iste eski ufukla göndermesin); sonra gider. */
  let uyaniyor = false;
  /** Bugün paketi; `zorla` değilse yalnız içerik değiştiyse gider (Telegram/masaüstü değişiklikleri tikte yakalanır). */
  const bugunGonder = async (zorla: boolean): Promise<void> => {
    const c = cihaz();
    if (c === null || uyaniyor) return;
    const paket = bugun.paket(c.id, { isTtlSaat: isTtlSaat(), pushPlaniBitis: push.ufukBitis, onaySayisi: onaylar.sayi() });
    const iz = kanonik({ ...paket, rev: 0, uretildi: 0, c: c.id });
    if (!zorla && iz === sonBugunIzi) return;
    if (await yuk(paket) !== null) sonBugunIzi = iz;
  };
  // Proje ve ortam görünümleri ayrı izlenir; canlı tikte yalnız değişen gider.
  const [projeSuzgeci, ortamSuzgeci] = [gorunumSuzgeci(yuk), gorunumSuzgeci(yuk)];
  const projeGonder = (zorla: boolean): Promise<string | null> => projeSuzgeci(
    projeListesiUret(k.etkin(), depo, kimlik, k.kayitModu, rev(), (id) => onaylar.bilinenProfiller(id)), cihaz()?.id ?? null, zorla);
  const ortamGonder = (zorla: boolean, paneller = k.m5.ortamlar.coolifyDurumu()): Promise<string | null> => ortamSuzgeci(
    ortamOzetiUret(paneller, kimlik, k.kayitModu, rev(), saat()), cihaz()?.id ?? null, zorla);
  // Kesinti/iyileşme kilit ekranında nötr: ad, UUID, panel yok.
  const nobet = new CoolifyNobeti({ saat, kayit: depo.nobetKaydi(saat), bildir: (m) => push.simdi(cihaz(), { anahtar: `ortam|${saat()}`, tur: 'is', ...m, etiket: 'ortam' }) });
  const anliklar = {
    kayit: () => yuk(kayitModuYuku(k.kayitModu)),
    bugun: () => bugunGonder(true),
    proje: () => projeGonder(true),
    onay: async () => {
      const kartlar = onaylar.kartlar();
      const r = await yuk({ tur: 'onay.liste', modRev: k.kayitModu.rev, rev: rev(), kartlar });
      // Yeni kart: nötr, gövdesiz push (uzaktan tek onay uyarısı).
      if (onaylar.yeniKartVar(kartlar) && pushIzni('onay')) void push.simdi(cihaz(), { anahtar: `onay|${saat()}`, tur: 'onay', baslik: 'Onay bekliyor', govde: '', etiket: 'onay' });
      return r;
    },
    ortam: () => ortamGonder(true),
    oturum: () => yuk(onaylar.oturumDurumu()),
    masa: () => masa.gonder(true),
    kota: () => kotaGonder(true),
    ...(yonetici === undefined ? {} : { yonetici: () => yonetici.gonder(true) }),
  };
  let sonOnayListesi = 0;
  const gorunumleriGonder = async (): Promise<void> => {
    await anliklar.bugun(); await anliklar.proje(); await anliklar.onay(); sonOnayListesi = saat();
    await anliklar.ortam(); await anliklar.oturum(); await anliklar.masa(); await anliklar.kota();
    await anliklar.yonetici?.();
  };
  // Kayıt modu yükü diğerlerinden önce: telefon hassas önbelleği hemen düşürür.
  const hepsiniGonder = async (): Promise<void> => { await anliklar.kayit(); await gorunumleriGonder(); };

  const durdur = { db: k.db, depo, masa: (id: string) => masa.kabul(id), kayitModu: k.kayitModu, orkestra: () => k.orkestra ?? null, log: k.log };
  const dagit = dagiticiKur({ depo, isler, masa, durdur: (y, b) => isDurdur(durdur, y, b), onaylar, bugun, push, cihaz, saat, yuk, anliklar, ...(yonetici === undefined ? {} : { yonetici }), ...(k.terminal === undefined ? {} : { terminal: k.terminal, terminalBaglami: { etkin: k.etkin, kimlik, kayitModu: k.kayitModu, ekler: k.orkestra?.ekler ?? null } }) });

  const gelen = new GelenIsleyici({
    depo, anahtarlar: () => anahtarlar.oku(), saat, isTtlSaat, canliAni: () => baglanti.canliAni, isle: dagit,
    sonucGonder, teslim: (idler) => { gonder({ t: 'teslim', idler }); }, log: k.log,
  });

  async function canliyaGec(): Promise<void> {
    // Uyanış sırası: iptal cihaz denetimi → giden kutusu → kuyruk (bütün sayfalar toplanır, küme öncelikle tek
    // parti) → kayıt modu → push planı → anlık görünümler. Yarım küme işlenmez; zarflar rölede kalır (uyanisKuyrugu.ts).
    for (const cihazId of depo.iptalCihazlar()) gonder({ t: 'cihaz.iptal', cihazId });
    giden.bosalt();
    uyaniyor = true;
    try {
      const guncel = await uyanis.bosalt(async (zarflar) => {
        await gelen.parti(zarflar);
        // Toplama bittikten sonra gelen canlı zarflar da teslim edilsin.
        await gelen.bekle();
      });
      if (!guncel || cihaz() === null) return;
      // Plan Bugün paketinden önce: paket yeni gönderilen ufku taşır (gönderilemezse eski ufuk kalır).
      await anliklar.kayit();
      await push.yenile(cihaz(), true);
    } finally { uyaniyor = false; }
    await gorunumleriGonder();
    await isler.esitle();
  }

  function cerceve(c: RoleCercevesi): void {
    switch (c.t) {
      case 'zarf': if (!uyanis.ekle(c.zarf)) void gelen.zarf(c.zarf); return;
      case 'bekleyen.bitti': uyanis.bitti(c.kalan); return;
      case 'alindi': giden.alindi(c.id); return;
      case 'suresi_doldu': giden.suresiDoldu(c.idler); return;
      case 'esleme.katilim': void esleme.katilim(c.katilim); return;
      case 'push.durum':
        if (c.durum !== 'gecerli') { depo.pushSil(c.cihazId); push.sifirla(); k.log('mobil köprü: push aboneliği geçersiz'); }
        return;
      case 'hata':
        k.log(`mobil köprü: röle hatası (${c.kod})`);
        // Kimlikli hata giden zarfın reddidir: kalıcıysa satır düşer, geçiciyse tikte yeniden gönderilir.
        if (c.id !== undefined && giden.reddedildi(c.id, c.kod) === 'yeniden') gidenYeniden = true;
        return;
      default: return;
    }
  }

  let onayZamani: (() => void) | null = null;
  const onayDegisti = (): void => {
    if (onayZamani !== null || !baglanti.bagli) return;
    onayZamani = z.sonra(ONAY_GECIKME_MS, () => { onayZamani = null; sonOnayListesi = saat(); void anliklar.onay(); });
  };
  const ONAY_OLAYLARI = new Set(['onay.bekliyor', 'onay.cozuldu', 'onay.suresiDoldu', 'plan.hazir', 'gorev.basladi',
    'gorev.bitti', 'gorev.hata', 'gorev.iptal', 'telegram.komut', 'coolify.yazma']);

  // Olay aboneliği yalnız köprü etkinken (boş ofiste abone yok).
  let olayAboneligi: (() => void) | null = null;
  const aboneligiDenetle = (): void => {
    if (mobil() === null) {
      olayAboneligi?.();
      olayAboneligi = null;
      return;
    }
    olayAboneligi ??= k.yazici.abone(k.yazici.sonOlayId(), (o) => {
      if (cihaz() === null) return;
      isler.olay(o);
      masa.olay(o);
      if (ONAY_OLAYLARI.has(o.type)) onayDegisti();
    });
  };

  async function tik(d: Tik): Promise<void> {
    aboneligiDenetle();
    baglanti.tik(d.uykudanDondu);
    if (baglanti.durum !== 'canli') return;
    if (gidenYeniden) {
      gidenYeniden = false;
      giden.bosalt();
    }
    await bugunGonder(false);
    await projeGonder(false);
    const paneller = k.m5.ortamlar.coolifyDurumu();
    await ortamGonder(false, paneller);
    await masa.gonder(false);
    await kotaGonder(false);
    await nobet.gozle(paneller);
    await push.yenile(cihaz());
    if (d.simdi - sonOnayListesi >= ONAY_YENILEME_MS && onaylar.sayi() > 0) {
      sonOnayListesi = d.simdi;
      await anliklar.onay();
    }
    depo.budama(d.simdi);
  }

  mobilMetotlariKaydet(k.sunucu, {
    'mobil.durum': () => durum(),
    'mobil.anahtarHazirla': async () => {
      const a = await anahtarlar.hazirla();
      baglanti.denetle();
      return { macAnahtari: a.ed.acik };
    },
    'mobil.eslemeBaslat': () => esleme.baslat(),
    'mobil.eslemeDurum': (p) => esleme.durum(p.eslemeId),
    'mobil.eslemeOnayla': async (p) => { await esleme.onayla(p.eslemeId, p.sas); return { tamam: true as const }; },
    'mobil.eslemeIptal': (p) => { esleme.iptal(p.eslemeId); return { tamam: true as const }; },
    'mobil.cihazIptal': async () => {
      const id = depo.cihazIptal(saat());
      if (id === null) throw new MobilHatasi('cihaz_yok');
      push.sifirla();
      onaylar.oturumKapat();
      // Yerel iptal hemen; başarı ancak röle bariyerle kabul ettiyse. Çevrimdışıysa bağlanınca ilk iş gönderilir.
      const yarim = 'Telefon Mac’te iptal edildi; röle henüz doğrulamadı (bağlanınca yeniden gönderilir)';
      if (!gonder({ t: 'cihaz.iptal', cihazId: id })) throw new MobilHatasi('role_bagli_degil', yarim);
      const s = await baglanti.bariyer();
      // `cihaz_yok`: röle cihazı hiç tanımıyor, zaten erişemez.
      if (!s.tamam || s.hatalar.some((h) => h !== 'cihaz_yok')) throw new MobilHatasi('role_bagli_degil', yarim);
      return { tamam: true as const };
    },
  }, () => k.kayitModu.acik);

  async function durum(): Promise<MobilDurumSonucu> {
    aboneligiDenetle();
    baglanti.denetle();
    const c = depo.sonCihaz();
    const a = mobil() === null && anahtarlar.edAcik() === null ? null : await anahtarlar.oku().catch(() => null);
    return {
      etkin: mobil() !== null, roleUrl: k.etkin()?.mobil?.roleUrl ?? null, kopru: baglanti.durum,
      macAnahtari: a?.ed.acik ?? anahtarlar.edAcik(),
      cihaz: c === null ? null : { kimlikKisa: c.id.slice(0, 8), durum: c.durum, eslendi: c.eslendi, pushVar: c.push !== null },
      bekleyenGiden: depo.gidenSayisi(), sonBaglanti: baglanti.sonBaglanti,
    };
  }

  return {
    baglanti, depo, durum, tik, pushYenile: () => { if (baglanti.durum === 'canli') void push.yenile(cihaz()); },
    bekle: async () => { await gelen.bekle(); await yonetici?.bekle(); await giden.bosaltBekle(); },
    baslat() {
      // Önceki örnekte yarım kalanlar: kalıcı ve yeniden yürütülebilir olan (yan etkisi denetlenerek) yürür, diğeri `belirsiz`.
      const yarim = depo.yarimKalanlar(saat(), (tur) => KURTARILABILIR.has(tur));
      for (const s of yarim.belirsiz) void sonucGonder(s.islemId, { durum: 'belirsiz', kod: 'belirsiz' });
      for (const s of yarim.kurtarilacak) void gelen.kurtar(s);
      const birakMod = k.kayitModu.degisince(() => {
        if (k.kayitModu.acik) { esleme.sifirla(); onaylar.jetonlar.temizle(); }
        if (baglanti.bagli) void hepsiniGonder();
      });
      const durdurTik = zamanlayiciBaslat({ saat, tik: (d) => tik(d), hata: () => k.log('mobil köprü tik hatası') });
      return async () => {
        birakMod();
        olayAboneligi?.();
        olayAboneligi = null;
        onayZamani?.();
        await durdurTik();
        baglanti.kapat();
        isler.kapat(); soru.kapat(); masa.kapat(); yonetici?.kapat();
        esleme.sifirla();
        await gelen.bekle();
        await giden.bosaltBekle();
      };
    },
  };
}
