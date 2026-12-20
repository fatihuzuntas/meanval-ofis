// Host servis kompozisyonu (plan §3.2): sırayla kur → RPC kaydı → (bind sonrası) arka plan başlat;
// kapanışta ters sırada durdur. Yapılandırması kapalı servis sıfır iş yapar (boş ofis: sıfır token, ağ ve spawn 0).
// Yeni servis eklerken: `kur` içinde kur + RPC kaydı, `baslat` içinde arka plan + yigin.ekle satırı.
import type { OfisYaml } from '@ofis/contracts';
import { MacKanali } from '../bildirim/macKanali.js';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { ConfigYazici } from '../config/yazici.js';
import { ConfigYukleyici } from '../config/yukleyici.js';
import type { Db } from '../db.js';
import type { IntakeKayit } from '../intake/kaydet.js';
import type { IntakeOturumlari } from '../intake/oturum.js';
import { intakeMetotlariKaydet } from '../ipc/intakeKayit.js';
import { cekirdekMetotlariKaydet } from '../ipc/metotlar.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { hatirlatmaMetotlariKaydet } from '../kisisel/hatirlatma/depolar.js';
import { KurumEsleme } from '../kurum/esleme.js';
import type { OlayYazici } from '../olayYazici.js';
import type { OrkestraServisi } from '../orkestrasyon/index.js';
import type { YasamServisi } from '../yasam/servis.js';
import type { YetenekServisi } from '../yetenek/servis.js';
import type { OfisYollari } from '../yollar.js';
import { adaptorKaydiKur, runtimeOku, type AdaptorKaydi } from './adaptorler.js';
import { arkaPlanYoneticisiKur } from './arkaPlan.js';
import { bildirimKatmaniKur, uretimPolitikaKaynagi, type BildirimKatmani } from './bildirim.js';
import { bostaIzleyiciBaslat } from './bosta.js';
import { ekIsCikarimKur, intakeKur, intakeMetotlariniKaydet } from './intake.js';
import type { IzlenenEnvanter } from './izlenen.js';
import {
  abonelikKapaliMi, abonelikKasasi, hatirlatmaKatmaniKur, kasaTutucuKur, ozelVadeIzniKur, vadeKuyrukKaynagi, vadeRpcKaynagi,
  type HatirlatmaKatmani, type KasaTutucu,
} from './kisisel.js';
import { keychainSirOkuyucu } from './keychain.js';
import { hesapRutinKur, type HesapRutinKatmani } from './hesapRutin.js';
import { ikiEkranKur } from './ikiEkran.js';
import { kaynakKur } from './kaynak.js';
import { kisiselMkKaydet, type KisiselMkKatmani } from './kisiselMk.js';
import { m3Kur, yetenekKur, type M3Katmani } from './m3.js';
import { coolifyPaneliVar, coolifyPanelUrl, m5Kur, type M5Katmani } from './m5.js';
import { finansCalisaniKur, finansCalisaniniBagla } from './finansCalisani.js';
import { gmKur, orkestraKur } from './orkestrasyon.js';
import { ozellikYoklayiciKur } from './ozellikYoklama.js';
import { politikaMetotlariKaydet } from './politika.js';
import { telegramGunlukDurumu } from '../telegram/baglanti.js';
import { telegramAcikMi, telegramGorunumu } from '../telegram/anahtar.js';
import { ilacAcikMi, ilacGorunumu } from '../kisisel/hatirlatma/anahtar.js';
import { sahneMetotlariKaydet } from './sahne.js';
import { terminalKur } from './terminal.js';
import { baglantilarKur, telegramTamYetkiKur } from './tamYetki.js';
import { calistirKur, envanterKur, eslemeAdaylari } from './projeler.js';
import { agKur, dinamikAg, showcaseKur, type ShowcaseKatmani } from './showcase.js';
import { DurdurmaYigini, varsayilanLog, type ServisDikisleri } from './tipler.js';
import { configIzleyiciBaslat, configMetotlariKaydet, ofisYamlBagiKur, type YapilandirmaKaynagi } from './yapilandirma.js';
import { yasamKur, yasamTaramasiBaslat } from './yasam.js';
import { defterKur } from './defter.js';
import type { CalistirServisi } from '../calistir/servis.js';
import type { GmRouter } from '../orkestrasyon/router.js';
import { kosuPidleriniOku } from '../simdi/depo.js';
import { uzlastirmaMetotlariKaydet } from '../orkestrasyon/uzlastirma.js';
import { blenderKapisiKur } from '../orkestrasyon/yetenekKapisi.js';
import { zamanlayiciBaslat } from '../zamanlayici/tik.js';
import { gorevGizliligiKur } from '../cikis/gorevGizliligi.js';
import { notGorevKoprusuKur } from '../kisisel/notlar/gorevKoprusu.js';
import { uzaktanKomutlarKur } from './uzaktanKomut.js';
import { blenderliOzellikYoklayici, blenderProfiliKur } from './blenderProfili.js';
import { worktreeKancalariKur } from './worktree.js';
import { yoneticiAcilisKur } from './yonetici.js';
import { mobilKopruKur } from '../mobil/index.js';
import { claudeCoolifyMcpKur, coolifyAnahtarVarKur } from '../ortamlar/coolify/mcpSunucu.js';

export type { ServisDikisleri } from './tipler.js';
export type { YapilandirmaKaynagi } from './yapilandirma.js';

export interface KompozisyonGirdisi {
  yollar: OfisYollari;
  db: Db;
  sunucu: IpcSunucusu;
  yazici: OlayYazici;
  kayitModu: KayitModu;
  hostVersion: string;
  kaynak: YapilandirmaKaynagi | null;
  configYazici: ConfigYazici;
  /** M0 İş Kabul oturumları (verilirse M1a kaydı kurulmaz). */
  intakeM0?: IntakeOturumlari;
  dikis: ServisDikisleri;
  /** Boşta kapanma koşulu sağlanınca çağrılır. */
  bostaKapat: () => void;
}

export interface OfisServisleri {
  adaptorler: AdaptorKaydi;
  macKanali: MacKanali;
  showcase: ShowcaseKatmani;
  bildirim: BildirimKatmani;
  envanter: IzlenenEnvanter;
  calistir: CalistirServisi;
  intakeKayit: IntakeKayit | null;
  kurumEsleme: KurumEsleme;
  /** Etkin kişisel kasa; yapılandırma değişince açılır/kapanır. */
  kasa: KasaTutucu;
  hatirlatma: HatirlatmaKatmani;
  m3: M3Katmani;
  yetenek: YetenekServisi;
  orkestra: OrkestraServisi;
  yasam: YasamServisi | null;
  /** M5 Şu An + ortamlar. */
  m5: M5Katmani;
  /** M6 genel müdür (router + zincir). */
  gm: GmRouter;
  /** M10 ek hesaplar + M11 rutinler. */
  hesapRutin: HesapRutinKatmani;
}

export interface Kompozisyon {
  servisler: OfisServisleri;
  /** Bind sonrası: izleyici, zamanlayıcılar, sahiplenme, boşta izleyici. */
  baslat(): Promise<void>;
  /** Ters sırada düzenli durdurma; tekrar çağrılabilir. */
  durdur(): Promise<void>;
  /** Durdurma sürerken beklenen servis; yoksa null. */
  kapanisAsamasi(): string | null;
}

export async function servisleriKur(g: KompozisyonGirdisi): Promise<Kompozisyon> {
  const log = g.dikis.log ?? varsayilanLog;
  const yigin = new DurdurmaYigini(log);
  // Telegram/ilaç askıdayken tüm servisler `telegram` ve `kisisel.ilac` blokları olmadan görür.
  const etkin = ilacGorunumu(telegramGorunumu((): OfisYaml | null => g.kaynak?.etkinYapilandirma() ?? null, telegramAcikMi(g.dikis)), ilacAcikMi(g.dikis));
  const yukleyici = g.kaynak instanceof ConfigYukleyici ? g.kaynak : null;
  const configOzeti = (): string | null => yukleyici?.etkinOzet() ?? null;
  const saat = g.dikis.saat === undefined ? {} : { saat: g.dikis.saat };
  const ilk = etkin();
  log(`yapılandırma: ${ilk === null ? 'yok' : 'yüklendi'}${yukleyici === null ? '' : ' (izleyicili)'}`);
  // Kayıt modunda `ozel`/`finans` görevin olayları Görevler ve Canlı akışta satır oluşturmaz (v4 §26.2).
  g.kayitModu.gizlilikBagla(gorevGizliligiKur(g.db));
  // Onay/izleyici/elle yükleme sonrası: ağ hedefleri, kasa ve arka plan işleri yeni yapılandırmaya uyar.
  let degisti: () => void = () => undefined;
  configMetotlariKaydet(g.sunucu, yukleyici, () => degisti());
  // Mod değişince içeriksiz olay: başka bağlantıdaki aboneler de yeni modRev'i hemen öğrenir.
  yigin.ekle('mod bildirimi', g.kayitModu.degisince(() => {
    try { g.yazici.yaz({ type: 'kayitModu.degisti', ts: Date.now() }); } catch { log('mod bildirimi yazılamadı'); }
  }));

  // Kasa → M3 (kalkan/git) → adaptörler → ağ/showcase/finans → intake → bildirim+kişisel → projeler → orkestra.
  const kasa = kasaTutucuKur(g.yollar, g.dikis, log);
  kasa.denetle(ilk);
  yigin.ekle('kasa', () => kasa.kapat());
  log(`kasa: ${kasa.al()?.durum ?? 'kapalı'}`);

  const m3 = m3Kur({
    db: g.db, yazici: g.yazici, sunucu: g.sunucu, yollar: g.yollar, etkin, log,
    kayitModuAcik: () => g.kayitModu.acik, panelUrl: (hedef, projeId) => coolifyPanelUrl(etkin(), hedef, projeId), ...saat,
  });
  yigin.ekle('kalkan', () => m3.kapat());
  const runtime = g.dikis.runtime !== undefined ? g.dikis.runtime : await runtimeOku(g.yollar.runtime);
  const blender = blenderProfiliKur({ db: g.db, etkin, log, ...saat });
  const finans = finansCalisaniKur({ db: g.db, etkin, kayitModu: g.kayitModu, ofisYamlYolu: g.yollar.ofisYaml, log, ...saat });
  const sirOku = g.dikis.sirOku ?? keychainSirOkuyucu(g.yollar.gelistirme);
  const adaptorler = adaptorKaydiKur({
    etkin, runtime, kosularDizini: `${g.yollar.veri}/kosular`, kancalar: m3.adaptorKancalari, finansMcp: finans.finansMcp,
    codexMcpProfili: (t) => blender.argumanlar(t), claudeMcp: claudeCoolifyMcpKur({ etkin, sirOku: g.dikis.sirOku, gelistirme: g.yollar.gelistirme, log }),
    ...(g.dikis.claudeQuery === undefined ? {} : { claudeQuery: g.dikis.claudeQuery }),
  });
  log(`adaptörler: ${adaptorler.idler().join(', ')}`);
  const agTutucu = dinamikAg(() => agKur(etkin(), g.dikis));
  const ag = agTutucu.ag;
  const showcase = showcaseKur({ db: g.db, ag, etkin, yazici: g.yazici, gelistirme: g.yollar.gelistirme, dikis: g.dikis, sunucu: g.sunucu });
  log(`showcase: ${showcase.crm.hedef() === null ? 'bağlı değil' : 'hedef var'}`);
  const bag = ofisYamlBagiKur(g.kaynak, g.yollar, g.configYazici);
  const intakeKayit = g.intakeM0 !== undefined ? null : await intakeKur({ db: g.db, yollar: g.yollar, bag, crm: showcase.crm, adaptorler, yazici: g.yazici, ...saat });
  log(`intake: ${intakeKayit !== null ? 'M1a (araçsız Claude; çalışan istekte çözülür)' : g.intakeM0 !== undefined ? 'M0 oturumları' : 'sağlayıcı yok'}`);

  const macKanali = new MacKanali({
    kayitModuAcik: () => g.kayitModu.acik, ...saat, adIzinli: () => etkin()?.kisisel?.ilac?.macBildirimdeAd === true,
  });
  // Tam yetki K3: PIN oturumu + yetkili komutlar (servisler orkestradan sonra bağlanır); PIN kilidi Mac'e bildirilir.
  const tg = telegramTamYetkiKur({ db: g.db, mac: macKanali, yazici: g.yazici, kayitModu: g.kayitModu, etkin, sirOku, log, ...saat });
  let hatirlatmaKatmani: HatirlatmaKatmani | null = null;
  const uzaktan = uzaktanKomutlarKur(etkin, g.yazici, log, g.dikis.saat);
  // Kişisel MK katmanı (takvim/notlar/kfinans) aşağıda kurulur; özet blokları geç bağlanır.
  let kisiselMk: KisiselMkKatmani | null = null;
  const bildirim = bildirimKatmaniKur({
    kisiselOzetBloklari: (gun) => kisiselMk?.ozetBloglari(gun, g.kayitModu.acik) ?? [],
    db: g.db, sunucu: g.sunucu, yazici: g.yazici, kayitModu: g.kayitModu, ag, etkin, configOzeti, sirOku,
    ekTik: () => {
      tg.pinKilidi.denetle();
      // Gönderilemeyen görev bitişleri 60 sn'de bir yeniden denenir; bekleyen yoksa ağ yok.
      void tg.yetki.bitisTiki();
    },
    finansServisi: showcase.finans, kasaKaynak: vadeKuyrukKaynagi(kasa, etkin), ozelVadeIzinli: ozelVadeIzniKur(kasa, etkin), log, ...saat,
    kisiselKur: (depo, politika) => (hatirlatmaKatmani = hatirlatmaKatmaniKur({
      db: g.db, yollar: g.yollar, etkin, kasa, kayitModu: g.kayitModu, yazici: g.yazici, macKanali,
      telegram: { etkin, sirOku, ag }, telegramAcik: telegramAcikMi(g.dikis), log, komutlar: uzaktan.kaynak, yetki: tg.yetki, ...saat,
    }, depo, politika)),
  });
  const hatirlatma = hatirlatmaKatmani as HatirlatmaKatmani | null;
  if (hatirlatma === null) throw new Error('Hatırlatma katmanı kurulamadı');
  hatirlatmaMetotlariKaydet(g.sunucu, hatirlatma.servis);
  // Politika kartı (lead kararı a): bildirim katmanıyla aynı üretim kaynağı ve politika.
  politikaMetotlariKaydet({
    sunucu: g.sunucu, yazici: g.yazici, politika: bildirim.politika, etkin, sirOku,
    kaynak: uretimPolitikaKaynagi(etkin, () => configOzeti() !== null), ...saat,
    telegramDinleme: () => hatirlatma.telegramDinleme(),
  });
  // D8/D9: gerçek kasa, adaptörler, not.ata görev köprüsü (talep kimliği görevle aynı işlemde; açılışta
  // bekleyenler `gorevBul` ile uzlaştırılır). Orkestra aşağıda kurulur; köprü onu geç çözer.
  let orkestraRef: OrkestraServisi | null = null;
  const notKoprusu = notGorevKoprusuKur(g.db, (p, ek) => {
    if (orkestraRef === null) throw new Error('Orkestrasyon henüz kurulmadı');
    return orkestraRef.olustur(p, ek);
  });
  kisiselMk = kisiselMkKaydet({
    sunucu: g.sunucu, kasa, yollar: g.yollar, etkin, macKanali, runtime, log, notDegisti: () => mobil.pushYenile(), yazici: g.yazici,
    gorevOlustur: () => (orkestraRef === null ? undefined : notKoprusu.gorevOlustur),
    gorevBul: notKoprusu.gorevBul,
    // D9 kisiselMk.ts:99: not bildirimi Mac politikasının güncel kabulüne bağlı.
    macPolitikasiIzinli: () => bildirim.politika.izin('mac', 'kisisel_hatirlatma') !== null,
    agSecenekleri: {
      ...(g.dikis.fetchFn === undefined ? {} : { fetchFn: g.dikis.fetchFn }),
      ...(g.dikis.cozumleFn === undefined ? {} : { cozumleFn: g.dikis.cozumleFn }),
    },
    ...(g.dikis.googleSirlar === undefined ? {} : { googleSirlar: g.dikis.googleSirlar }),
    ...(g.dikis.eventKit === undefined ? {} : { eventKit: g.dikis.eventKit }),
    ...saat,
  });
  const kisiselKatman = kisiselMk;

  const envanter = envanterKur({ db: g.db, veriDizini: g.yollar.veri, ag, etkin, yazici: g.yazici, dikis: g.dikis });
  const kurumEsleme = new KurumEsleme(bag, eslemeAdaylari(envanter));
  const calistir = calistirKur({
    db: g.db, veriDizini: g.yollar.veri, ag, etkin, yazici: g.yazici, dikis: g.dikis, ofisYamlYolu: g.yollar.ofisYaml,
  });
  const yetenek = yetenekKur({
    db: g.db, yazici: g.yazici, etkin, ofisYamlYolu: g.yollar.ofisYaml, kayitliSaglayicilar: () => adaptorler.idler(),
    ozellikYoklayici: blenderliOzellikYoklayici(ozellikYoklayiciKur(runtime), blender, log),
    runtimeYolu: g.yollar.runtime, coolifyAnahtari: coolifyAnahtarVarKur({ etkin, sirOku: g.dikis.sirOku, gelistirme: g.yollar.gelistirme }), ...saat,
  });
  const kaynakIzleyici = kaynakKur({
    sunucu: g.sunucu, db: g.db, veriDizini: g.yollar.veri, log, ...saat, ...(g.dikis.kaynak === undefined ? {} : { dikis: g.dikis.kaynak }),
  });
  const orkestra = orkestraKur({
    db: g.db, yazici: g.yazici, yollar: g.yollar, etkin, adaptorler, bag, runtime, configOzeti, log, kaynak: kaynakIzleyici,
    kancalar: worktreeKancalariKur({
      etkin, veriDizini: g.yollar.veri, yazici: g.yazici, log, kart: (runId, o) => m3.kalkan.oneriler.ekle(runId, [o]), ...saat,
    }, m3.kancalar),
    yetenekOnKosulu: yetenek.onKosul, blenderKapisi: blenderKapisiKur(() => blender.durum()), ...saat,
  });
  orkestraRef = orkestra;
  yigin.ekle('kaynak kuyruk', kaynakIzleyici.kademeDegisince(() => orkestra.pompala()));
  await (await import('./ekler.js')).eklerKur(g.sunucu, orkestra.ekler);
  uzlastirmaMetotlariKaydet(g.sunucu, g.db, orkestra);
  m3.kuyrukBagla(() => orkestra.pompala());
  const gm = gmKur({
    sunucu: g.sunucu, servis: orkestra, db: g.db, yazici: g.yazici, yollar: g.yollar, etkin, adaptorler,
    yetenek: yetenek.servis, log, ...saat,
  });
  const hesapRutin = hesapRutinKur({
    sunucu: g.sunucu, db: g.db, yazici: g.yazici, veriDizini: g.yollar.veri, bag, runtime, etkin, orkestra, log, ...saat,
  });
  yigin.ekle('hesap yoklaması', () => hesapRutin.hesap.durdur());
  const m5 = m5Kur({
    db: g.db, sunucu: g.sunucu, yazici: g.yazici, etkin, kosularDizini: `${g.yollar.veri}/kosular`,
    ofisYamlYolu: g.yollar.ofisYaml, sirOku, bildirim: { depo: bildirim.depo, politika: bildirim.politika, yazici: g.yazici },
    dikis: g.dikis, finansGorunumu: () => showcase.finans.gorunumAl(),
    oneri: { musteri: showcase.musteri.servis, defter: showcase.defter, faturalar: vadeKuyrukKaynagi(kasa, etkin), envanterDepo: envanter.depo, yamlBagi: bag, ekIsCikarim: ekIsCikarimKur({ yollar: g.yollar, bag, adaptorler }) },
  });
  uzaktan.bagla({ simdi: m5.simdi, calistir });
  finansCalisaniniBagla(finans, m5, showcase.musteri.servis);
  tg.yetki.bagla({
    oturum: tg.oturum, gm, calistir, kalkan: m3.kalkan, simdi: m5.simdi,
    coolify: m5.coolifyYazma,
  });
  yigin.ekle('telegram yetki', () => tg.yetki.kapat());
  sahneMetotlariKaydet({
    sunucu: g.sunucu, db: g.db, etkin, ofisYamlYolu: g.yollar.ofisYaml, envanterDeposu: () => envanter.depo, ...saat,
  });
  const yasam = yasamKur({
    db: g.db, yazici: g.yazici, ofisYamlYolu: g.yollar.ofisYaml, veriDizini: g.yollar.veri, configYazici: g.configYazici, yukleyici, log, ...saat,
    coolifyGozlemi: () => m5.ortamlar.coolifyDurumu(),
  });
  defterKur({ sunucu: g.sunucu, db: g.db, etkin, ofisYamlYolu: g.yollar.ofisYaml, ...saat });
  const terminal = terminalKur({
    sunucu: g.sunucu, db: g.db, kayitModu: g.kayitModu, yollar: g.yollar, etkin, runtime, gm,
    ekler: orkestra.ekler, simdi: m5.simdi, pompala: () => orkestra.pompala(), kaynak: kaynakIzleyici,
    yamlBagi: bag, yukleyici, configDegisti: () => degisti(), log, ...saat,
  });
  kaynakIzleyici.terminalKaynaklariBagla(() => terminal.canliSayisi(), () => terminal.kabuk.sayi);
  // Boş ofis (spawn 0): bağlı istemci, canlı terminal/kabuk ve aktif/kuyrukta koşu yokken periyodik ölçüm yapılmaz.
  kaynakIzleyici.etkinlikBagla(() =>
    g.sunucu.baglantiSayisi > 0 || terminal.canliSayisi() > 0 || terminal.kabuk.sayi > 0
    || orkestra.aktifSayisi > 0 || orkestra.kuyrukSayisi > 0);
  yigin.ekle('terminal', () => terminal.kapat());
  kisiselKatman.ilanBagla(terminal);

  cekirdekMetotlariKaydet({
    sunucu: g.sunucu, yayinci: g.yazici, hostVersion: g.hostVersion, macKanali,
    finansServisi: showcase.finans, odemeYonu: (id) => showcase.musteri.servis.odemeYonu(id), kurumEsleme, envanterServisi: envanter, calistirServisi: calistir,
    orkestraServisi: orkestra, yetenekServisi: yetenek.servis, kancaOnayKapisi: m3.gitKapisi,
    vadeKasaKaynak: vadeRpcKaynagi(kasa, etkin), etkinYapilandirma: etkin,
    abonelik: {
      kasa: abonelikKasasi(kasa, etkin), abonelikKapali: () => abonelikKapaliMi(etkin),
      kurumEtkinMi: (kimlik) => etkin()?.kurumlar?.[kimlik] !== undefined,
      ...(g.dikis.saat === undefined ? {} : { simdi: g.dikis.saat }),
    },
    ...(yasam === null ? {} : { yasamServisi: yasam }),
  });
  // M1a kaydı yoksa intake.* yine kayıtlıdır: M0 oturumları ya da `saglayici_yok`.
  if (intakeKayit === null) intakeMetotlariKaydet(g.sunucu, g.kayitModu, g.intakeM0);
  else intakeMetotlariniKaydet(g.sunucu, intakeKayit, bag);
  // Tam yetki K2: Bağlantılar ekranı; yeni sır gelen döngüsünü hemen yeniden değerlendirir.
  let baglantiDegisti: () => void = () => undefined;
  const baglanti = baglantilarKur({
    sunucu: g.sunucu, db: g.db, yollar: g.yollar, dikis: g.dikis, kayitModu: g.kayitModu, etkin, sirOku, ag,
    hatirlatma, oturum: tg.oturum, degisti: () => baglantiDegisti(), log, ...saat,
  });
  yigin.ekle('bağlantı eşlemesi', baglanti.kapat);
  // Yönetici (root) komutu: soket bind sonrası dinlenir; Cep köprüsü bayrakla kapalı (`mobil/yonetici.ts`).
  const yonetici = yoneticiAcilisKur({ yollar: g.yollar, kayitModu: g.kayitModu, tokenDogrula: (t) => g.sunucu.kancaTokenDogrula(t),
    terminalListe: () => terminal.servis.liste(), log, ...saat });
  yigin.ekle('yönetici', () => yonetici.kapat());
  const mobil = mobilKopruKur({ db: g.db, sunucu: g.sunucu, yazici: g.yazici, kayitModu: g.kayitModu, etkin, sirOku, dikis: g.dikis, ...yonetici.mobil,
    yollar: g.yollar, terminal: terminal.mobil, hatirlatma, kasa, kisiselMk: kisiselKatman, gm, calistir, kalkan: m3.kalkan, m5, tg, showcase, hesapRutin, orkestra, log, ...saat });

  const servisler: OfisServisleri = {
    adaptorler, macKanali, showcase, bildirim, envanter, calistir, intakeKayit, kurumEsleme, kasa, hatirlatma,
    m3, yetenek: yetenek.servis, orkestra, yasam, m5, gm, hesapRutin,
  };
  let basladi = false;
  // Arka plan işleri yalnız yapılandırması/erişimi varken; yapılandırma değişince yeniden değerlendirilir.
  const arkaPlan = arkaPlanYoneticisiKur({
    etkin, yukleyici, configOzeti, yazici: g.yazici, agYenile: () => agTutucu.yenile(), kasa,
    showcase, envanter, hatirlatma, yasam, kisiselKatman, basladiMi: () => basladi, log,
  });
  baglantiDegisti = () => { if (basladi) void arkaPlan.arkaPlanDenetle(); };
  degisti = arkaPlan.degisti;
  return {
    servisler,
    async baslat() {
      if (basladi) return;
      basladi = true;
      if (yukleyici !== null) {
        yigin.ekle('config izleyici', configIzleyiciBaslat(yukleyici, g.yollar.ofisYaml, log, (gecis) => {
          // Bozuk dosyada son geçerli korunur, özet değişmez: açık penceredeki uyarı kartı için içeriksiz olay.
          if (gecis) { try { g.yazici.yaz({ type: 'config.degisti', ts: Date.now() }); } catch { log('yapılandırma olayı yazılamadı'); } }
          degisti();
        }));
      }
      const bekleme = g.dikis.kapanisBeklemeMs;
      yigin.ekle('finans', async () => { if (!await showcase.finans.kapat(bekleme)) log('finans yenilemesi kapanışta iptal edildi'); });
      yigin.ekle('müşteri', async () => { if (!await showcase.musteri.servis.kapat(bekleme)) log('müşteri eşitlemesi kapanışta iptal edildi'); });
      yigin.ekle('envanter', async () => { if (!await envanter.kapat(bekleme)) log('envanter senkronu kapanışta iptal edildi'); });
      yigin.ekle('hatırlatma', () => hatirlatma.kapat());
      yigin.ekle('kişisel modüller', () => kisiselKatman.kapat());
      await arkaPlan.arkaPlanDenetle();
      if (!showcase.finans.calisiyor) log('finans: erişim yok (arka plan kapalı)');
      if (!envanter.calisiyor) log('envanter: github yapılandırması yok (arka plan kapalı)');
      yigin.ekle('bildirim döngüsü', bildirim.baslat());
      yigin.ekle('kişisel tiki', zamanlayiciBaslat({ ...saat, tik: (d) => kisiselKatman.tik(d.simdi), hata: () => log('kişisel tik hatası') }));
      log(`bildirim: outbox çalışanı açık; telegram ${await telegramGunlukDurumu(etkin()?.telegram, sirOku)}`);
      const sahiplenilen = await calistir.sahiplen().catch(() => 0);
      log(`çalıştır: ${sahiplenilen} süreç sahiplenildi`);
      yigin.ekle('çalıştır', () => calistir.kapat());
      await orkestra.baslat();
      yigin.ekle('orkestrasyon', () => orkestra.durdur());
      log('orkestrasyon: kuyruk açık');
      yigin.ekle('rutin tiki', hesapRutin.rutinTikBaslat());
      yigin.ekle('şu an tiki', m5.tikBaslat(() => {
        const veri = etkin();
        return veri !== null && (coolifyPaneliVar(veri) || calistir.yonetici.calisanVarMi() || kosuPidleriniOku(g.db).length > 0);
      }));
      if (yasam !== null) yigin.ekle('yaşam', yasamTaramasiBaslat(yasam, log, g.dikis.yasamIlkTaramaMs));
      await yonetici.baslat();
      yigin.ekle('mobil köprü', mobil.baslat());
      kaynakIzleyici.baslat();
      yigin.ekle('kaynak izleyici', () => kaynakIzleyici.durdur());
      yigin.ekle('iki ekran', ikiEkranKur({ db: g.db, yazici: g.yazici, macKanali, etkin, etkinKabuk: () => terminal.kabuk.etkinSayisi(), log, ...saat }).baslat());
      yigin.ekle('boşta izleyici', bostaIzleyiciBaslat({
        db: g.db, baglantiSayisi: () => g.sunucu.baglantiSayisi, calisanUygulamaVar: () => calistir.yonetici.calisanVarMi(),
        bekleyenBildirim: () => bildirim.bekleyenSayisi(), etkin, canliTerminal: () => terminal.canliSayisi(),
      }, g.bostaKapat, { ...g.dikis.bosta, ...saat }));
      log('zamanlayıcı tiki: açık');
    },
    durdur: () => yigin.hepsiniDurdur(),
    kapanisAsamasi: () => yigin.suren,
  };
}
