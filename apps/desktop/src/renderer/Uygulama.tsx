// Panel kabuğu (M1a-U): bağlantı, kurum seçici (⌘1–⌘6), mod doğrulaması, sekmeler. Kayıt modu arayüzden kalktı (K1).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OfisDurumuSemasi } from '@ofis/contracts';
import type { BaglantiDurumu } from '../ortak/kopru.js';
import { OfisBaglamiNesnesi, useModRev, type OfisBaglami } from './durum/baglam.js';
import { hataMetni, RpcIstemcisi } from './durum/istemci.js';
import { KaynakSaglayici } from './durum/kaynakDurumu.js';
import { OlayDeposu } from './durum/olayDeposu.js';
import { useSahneAnligi } from './durum/sahneGirdisi.js';
import { uzlastirmaYukle } from './durum/uzlastirma.js';
import { SahneKatmani } from './sahne/SahneKatmani.js';
import type { OdaHedefi } from './sahne/mantik/odaSecimi.js';
import { baglantiMetni, UstBar } from './kabuk/UstBar.js';
import { HostSurumSeridi } from './kabuk/HostSurumSeridi.js';
import { useTerminalPenceresi } from './kabuk/terminalPenceresi.js';
import { SekmeCubugu } from './kabuk/SekmeCubugu.js';
import { KomutPaleti, type GezinmeEylemi } from './kabuk/KomutPaleti.js';
import type { SekmeId, SekmeSayaclari } from './kabuk/sekmeler.js';
import { IlanSeridi } from './ortak/IlanSeridi.js';
import { KaynakSeridi } from './ortak/KaynakSeridi.js';
import { YapilandirmaOnayi } from './ortak/YapilandirmaOnayi.js';
import { kurumKisayolu, kurumListesi, secimKimlikleri, TUMU } from './ortak/kurumlar.js';
import { CanliAkis } from './sekmeler/CanliAkis.js';
import { useBekleyenKartRozeti } from './sekmeler/canli/rozetSayaci.js';
import { Composer, type KimeIstegi } from './sekmeler/Composer.js';
import { Finans } from './sekmeler/Finans.js';
import { Gorevler } from './sekmeler/Gorevler.js';
import { useTerminalSekmeleri, type TerminalSekmesi } from './sekmeler/terminal/TerminalPaneli.js';
import { TerminalGorunumu } from './sekmeler/terminal/TerminalGorunumu.js';
import { useKabukSekmeleri } from './sekmeler/terminal/kabukSekmeleri.js';
import { IsKabulKabugu } from './sekmeler/IsKabulKabugu.js';
import { Kisisel } from './sekmeler/Kisisel.js';
import type { KisiselIstegi } from './sekmeler/kisiselBolum.js';
import { KimNeYapabilir } from './sekmeler/KimNeYapabilir.js';
import { KurumEsleme } from './sekmeler/KurumEsleme.js';
import { OnayKutusu } from './sekmeler/OnayKutusu.js';
import { Musteriler } from './sekmeler/Musteriler.js';
import { Projeler, type OdakIstegi } from './sekmeler/Projeler.js';
import { Teslim } from './sekmeler/Teslim.js';
import { Vadeler } from './sekmeler/Vadeler.js';
import { SuAn } from './sekmeler/SuAn.js';
import { Ortamlar } from './sekmeler/Ortamlar.js';
import { Hesaplar } from './sekmeler/Hesaplar.js';
import { Rutinler } from './sekmeler/Rutinler.js';
import { Baglantilar } from './sekmeler/Baglantilar.js';

const GERI_OKUMA_OLAYI = 300;
/** Kayıt modunda ya da mod bilinmezken başlık kurum adı taşımaz (ekran kaydı, macOS başlık çubuğu). */
const BASLIK_NOTR = 'Ofis';
const BASLIK_NORMAL = 'Meanval Ofis';

/** Host sahnesinin sentetik "Atanmamış" kanadı (host baslat/sahne.ts `SAHNE_ATANMAMIS_KURUM`); çip değildir. */
const SAHNE_ATANMAMIS_KURUM = 'atanmamis:uzak';

export function Uygulama() {
  const istemci = useMemo(() => new RpcIstemcisi(window.ofis), []);
  const olaylar = useMemo(() => new OlayDeposu(), []);
  const [baglanti, setBaglanti] = useState<BaglantiDurumu | null>(null);
  const [kayitModu, setKayitModu] = useState<boolean | null>(null);
  /** `kayitModu`'nun doğrulandığı modRev; güncel revizyonla eşleşmeyen karede akış içeriksiz çizilir. */
  const [dogruRev, setDogruRev] = useState<number | null>(null);
  /** Bu bağlantıda mod bir kez doğrulandı: sonraki revizyon kilitlerinde paneller sökülmez, gizlenir. */
  const [panelKuruldu, setPanelKuruldu] = useState(false);
  const [kurum, setKurum] = useState(TUMU);
  const [tarifeOdagi, setTarifeOdagi] = useState(0);
  const [sekme, setSekme] = useState<SekmeId>('is-kabul');
  const [kimeIstegi, setKimeIstegi] = useState<KimeIstegi | null>(null);
  /** Sahnedeki planlama odası ya da palet: her yeni istek Kişisel'in o alt bölümünü öne getirir. */
  const [kisiselIstegi, setKisiselIstegi] = useState<KisiselIstegi | undefined>(undefined);
  const [ekler, setEkler] = useState<ReadonlyMap<string, string>>(new Map());
  const [oneriSayisi, setOneriSayisi] = useState(0);
  /** Fatura kuyruğundan açılan kart: Onay kutusu bu kartı öne getirir (`n` aynı karta yeniden gidişi ayırır). */
  const [oneriOdagi, setOneriOdagi] = useState<{ id: number; n: number } | null>(null);
  const [eslemeSayisi, setEslemeSayisi] = useState(0);
  const [hata, setHata] = useState<string | null>(null);
  const [dogrulamaDenemesi, setDogrulamaDenemesi] = useState(0);
  const [paletAcik, setPaletAcik] = useState(false);
  const [projeOdagi, setProjeOdagi] = useState<OdakIstegi | undefined>(undefined);
  /** Paletle gidilen sekmenin düğmesi palet kapandıktan sonra odaklanır (gizlenen panelde odak kaybolmasın). */
  const [sekmeOdagi, setSekmeOdagi] = useState<{ id: SekmeId; n: number } | null>(null);
  const sekmeyeGidildi = useRef(false);
  const bagli = baglanti?.durum === 'bagli';
  const modRev = useModRev(istemci);
  const sahneAnligi = useSahneAnligi(istemci, bagli, modRev, kayitModu, olaylar);
  // ofis.yaml kurumları (sıra + renk) doğrulanmış normal modda doğrudan sahne anlığından gelir; mod geçişinde anlık
  // zaten null döner. Ekler (proje panosu, vade) yalnız listede olmayan kimlikleri sona ekler.
  const yamlKurumlari = useMemo(
    () => (kayitModu === false ? sahneAnligi?.girdi.kurumlar.filter((k) => k.id !== SAHNE_ATANMAMIS_KURUM) : undefined),
    [kayitModu, sahneAnligi],
  );
  const kurumlar = useMemo(() => kurumListesi(ekler, yamlKurumlari), [ekler, yamlKurumlari]);
  const bekleyenKart = useBekleyenKartRozeti(olaylar);
  /** Açık gömülü terminaller: Görevler mod geçişinde yeniden kurulsa da sekmeler kalır (içerik yalnız bellekte). */
  const terminaller = useTerminalSekmeleri();
  const kabukSekmeleri = useKabukSekmeleri();
  /** Tam genişlik Terminal görünümü açık mı: açıkken sekme panelleri gizli, Görevler panel kurmaz. */
  const [terminalGorunumu, setTerminalGorunumu] = useState(false);
  /** Terminaller ayrık penceredeyken bu pencerede hiç terminal paneli kurulmaz (abonelik ayrık pencerede). */
  const pencere = useTerminalPenceresi();
  const ayrik = pencere.ayrik;
  useEffect(() => {
    if (ayrik) setTerminalGorunumu(false);
  }, [ayrik]);
  const yetenekGorevVer = useCallback((yetenekId: string) => {
    setKimeIstegi((onceki) => ({ yetenekId, n: (onceki?.n ?? 0) + 1 }));
  }, []);

  useEffect(() => window.ofis.baglanti(setBaglanti), []);

  // Bağlantı ya da kayıt modu revizyonu değişince durum + olay aboneliği baştan kurulur. Revizyon değiştiği
  // anda görünüm kilitlenir (kayitModu = null: ne kurum adı ne panel çizilir) ve yalnız o revizyon için
  // doğrulanmış `ofis.durum` yanıtıyla açılır; yanıt hata verirse kilit kalır (D6: Uygulama.tsx:91).
  useEffect(() => {
    olaylar.temizle();
    setKayitModu(null);
    // Önceki modda bildirilen kurumlar (ör. kayıt modunun "Kurum 1" takma adı) yeni moda taşınmaz.
    setEkler(new Map());
    if (!bagli) {
      // Kopuşta kayıt modu bilinmiyor sayılır: host başka bağlantıdan açılmış olabilir (D5 Uygulama.tsx:68).
      istemci.sifirla();
      setPanelKuruldu(false);
      return;
    }
    let iptal = false;
    let cik: (() => void) | null = null;
    void istemci.cagir('ofis.durum', {}, OfisDurumuSemasi).then((s) => {
      if (iptal || s === null) return;
      if (!s.ok) {
        setHata(hataMetni(s));
        return;
      }
      setHata(null);
      setKayitModu(s.veri.kayitModu);
      setDogruRev(modRev);
      setPanelKuruldu(true);
      cik = window.ofis.abone(Math.max(0, s.veri.lastEventId - GERI_OKUMA_OLAYI), (olay, rev) => {
        if (istemci.kabulEt(rev)) olaylar.ekle(olay);
      });
      // Açık onay/eylem/görev kayıtları host'un kalıcı durumundan; sonraki olaylar üstüne işlenir (d6).
      void uzlastirmaYukle(istemci, s.veri.lastEventId).then((u) => {
        if (!iptal) olaylar.uzlastirmaAyarla(u);
      });
    });
    return () => {
      iptal = true;
      cik?.();
    };
  }, [bagli, modRev, istemci, olaylar, dogrulamaDenemesi]);

  useEffect(() => {
    document.title = kayitModu === false ? BASLIK_NORMAL : BASLIK_NOTR;
  }, [kayitModu]);

  const kurumBildir = useCallback((id: string, ad?: string) => {
    setEkler((onceki) => {
      if (onceki.has(id) && (ad === undefined || onceki.get(id) === ad)) return onceki;
      return new Map(onceki).set(id, ad ?? onceki.get(id) ?? id);
    });
  }, []);

  // Seçili kurum yeniden bağlanış/mod revizyonunda korunur; yalnız seçici listesi kesinleştiğinde (kayıt modu ya da
  // ofis.yaml kurumları geldiğinde) listede yoksa Tümü'ne döner. Doğrulama sürerken (liste henüz yok) dokunulmaz.
  useEffect(() => {
    if (kayitModu === null || (kayitModu === false && yamlKurumlari === undefined)) return;
    setKurum((k) => (secimKimlikleri(kurumlar).includes(k) ? k : TUMU));
  }, [kayitModu, yamlKurumlari, kurumlar]);

  useEffect(() => {
    if (kayitModu !== false) return;
    const dinle = (e: globalThis.KeyboardEvent) => {
      const dizin = kurumKisayolu(e);
      const secenek = dizin === null ? undefined : secimKimlikleri(kurumlar)[dizin];
      if (secenek === undefined) return;
      e.preventDefault();
      setKurum(secenek);
    };
    window.addEventListener('keydown', dinle);
    return () => window.removeEventListener('keydown', dinle);
  }, [kurumlar, kayitModu]);

  // ⌘K / Ctrl+K her yerden (metin alanında da) paleti açar ya da kapatır; yakalama evresinde, alan kısayollarından önce.
  useEffect(() => {
    const dinle = (e: globalThis.KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      // Basılı tutulan tuşun yinelemesi paleti açıp kapatıp titretmesin.
      if (e.repeat) return;
      setPaletAcik((a) => !a);
    };
    window.addEventListener('keydown', dinle, true);
    return () => window.removeEventListener('keydown', dinle, true);
  }, []);

  // Sahne yalnız hedef kimliği bildirir; kişisel hedef yalnız doğrulanmış normal modda açılır (kayıt modunda yok sayılır).
  const odaSecildi = useCallback((h: OdaHedefi) => {
    if (h !== 'kisisel-bugun' || kayitModu !== false) return;
    sekmeyeGidildi.current = true;
    setSekme('kisisel');
    setKisiselIstegi((o) => ({ bolum: 'bugun', sayac: (o?.sayac ?? 0) + 1 }));
  }, [kayitModu]);

  const eslemeSayisiBildir = useCallback((n: number) => {
    setEslemeSayisi(n);
    // İlk açılışta eşlenmemiş proje varsa kart öne çıkar (v4 §26.3); kullanıcı gezindiyse zorlanmaz.
    if (n > 0 && !sekmeyeGidildi.current) setSekme('esleme');
  }, []);

  const sekmeSec = useCallback((id: SekmeId) => {
    sekmeyeGidildi.current = true;
    setTerminalGorunumu(false);
    setSekme(id);
  }, []);
  // Palet yalnız gezinir ve ön doldurur; onay ya da yazma ilgili ekranda kalır.
  const paletSec = useCallback((e: GezinmeEylemi) => {
    const sekmeyeGit = (id: SekmeId) => {
      sekmeSec(id);
      setSekmeOdagi((o) => ({ id, n: (o?.n ?? 0) + 1 }));
    };
    switch (e.tur) {
      case 'sekme': sekmeyeGit(e.sekme); return;
      case 'kisisel':
        sekmeyeGit('kisisel');
        setKisiselIstegi((o) => ({ bolum: e.bolum, sayac: (o?.sayac ?? 0) + 1 }));
        return;
      case 'kurum': setKurum(e.kurumId); return;
      case 'proje':
        // Odak sekme düğmesine değil, Projeler'in kendi kart odağına bırakılır.
        sekmeSec('projeler');
        setProjeOdagi((o) => ({ projeId: e.projeId, sayac: (o?.sayac ?? 0) + 1 }));
        return;
      case 'calisan': setKimeIstegi((o) => ({ calisanId: e.calisanId, n: (o?.n ?? 0) + 1 })); return;
    }
  }, [sekmeSec]);
  // Palet söküldükten sonraki commit'te hedef sekme düğmesi odak alır.
  useEffect(() => {
    if (sekmeOdagi !== null) document.getElementById(`sekme-${sekmeOdagi.id}`)?.focus();
  }, [sekmeOdagi]);
  const terminalAc = terminaller.ac;
  const { goster: pencereGoster } = pencere;
  // Soru kutusundan açılan terminal: Görevler'e geçilir, panel odak alır. Ayrıkken ayrık pencere öne gelir.
  const terminalAcildi = useCallback((s: TerminalSekmesi) => {
    terminalAc(s);
    if (ayrik) {
      pencereGoster(s.termId);
      return;
    }
    // Görünüm açıksa orada kalınır (yeni sekme görünümde belirir).
    if (!terminalGorunumu) sekmeSec('gorevler');
  }, [terminalAc, sekmeSec, terminalGorunumu, ayrik, pencereGoster]);
  const terminalDugmesi = useCallback(() => {
    if (ayrik) pencereGoster();
    else setTerminalGorunumu((a) => !a);
  }, [ayrik, pencereGoster]);
  const terminalAyrik = useMemo(() => (ayrik ? { oneGetir: pencereGoster } : undefined), [ayrik, pencereGoster]);
  // Ayrıkken Görevler'den (kart "Terminalde devam et", Kime, Geçmiş Sürdür/Tekrar aç) açılan oturum ayrık pencerede de öne gelir.
  const gorevTerminali = useMemo(() => (!ayrik ? terminaller : {
    ...terminaller,
    ac: (s: TerminalSekmesi) => { terminaller.ac(s); pencereGoster(s.termId); },
    degistir: (eski: string, yeni: TerminalSekmesi) => { terminaller.degistir(eski, yeni); pencereGoster(yeni.termId); },
  }), [ayrik, terminaller, pencereGoster]);
  const paletKapat = useCallback(() => setPaletAcik(false), []);
  const paletAc = useCallback(() => setPaletAcik(true), []);
  const sayaclar: SekmeSayaclari = useMemo(() => ({ esleme: eslemeSayisi, canli: bekleyenKart, 'onay-kutusu': kayitModu === false ? oneriSayisi : 0 }), [eslemeSayisi, bekleyenKart, oneriSayisi, kayitModu]);

  // Mod doğrulanırken (null) paneller en kısıtlı biçimde, kayıt modundaymış gibi çizilir.
  const etkinMod = kayitModu !== false;
  const baglam: OfisBaglami = {
    istemci, olaylar, kayitModu: etkinMod, modDogrulandi: kayitModu !== null && dogruRev === modRev, kurum, kurumlar,
    secKurum: setKurum, kurumBildir,
  };
  const kurumSecimi = secimKimlikleri(kurumlar);
  const kilitli = kayitModu === null;
  const gizli = (id: SekmeId) => kilitli || terminalGorunumu || sekme !== id;
  const aktif = (id: SekmeId) => !kilitli && !terminalGorunumu && sekme === id;

  return (
    <OfisBaglamiNesnesi.Provider value={baglam}>
      {/* Kaynak durumu (bellek/disk) belge görünürken yoklanır: şerit, sahne duraklatma, terminal onayı. */}
      <KaynakSaglayici istemci={istemci} bagli={bagli}>
      <SahneKatmani hostBagli={bagli} kayitModu={kayitModu !== false} odakKurum={kurum === TUMU ? null : kurum} girdi={sahneAnligi?.girdi ?? null} calisiyor={sahneAnligi?.calisiyor} sahipAdi={kayitModu === false ? sahneAnligi?.sahip?.ad ?? null : null} odaSecildi={odaSecildi} />
      <div className="uygulama">
        <UstBar
          baslik={kayitModu === false ? BASLIK_NORMAL : BASLIK_NOTR}
          kayitModu={kayitModu}
          baglanti={baglanti}
          bagli={bagli}
          kurum={kurum}
          kurumlar={kurumlar}
          kurumSecimi={kurumSecimi}
          kurumSec={setKurum}
          aramaAc={paletAc}
          terminalAc={terminalDugmesi}
          terminalAcik={terminalGorunumu}
        />
        {/* Sekme çubuğu üst barın hemen altında: şerit ve onay kartı sahne açıkken sağ sütuna çekilir (canlı tur 17). */}
        <SekmeCubugu sekme={sekme} sayaclar={sayaclar} sec={sekmeSec} />
        <HostSurumSeridi />
        <KaynakSeridi />
        {hata !== null && <p role="alert" className="hata seritli">{hata}</p>}
        {bagli && kayitModu !== null && <YapilandirmaOnayi bagli={bagli} />}
        {kayitModu === false && <IlanSeridi bagli={bagli} onTerminal={terminalAcildi} />}
        <main>
          {!bagli ? (
            <p className="kart" role="status">Host'a bağlanılamıyor: {baglantiMetni(baglanti)}</p>
          ) : kilitli && (
            // Mod host'tan doğrulanana kadar hiçbir panel (kişisel/kurum verisi) görünmez.
            <p className="kart" role="status">
              {hata === null ? 'Kayıt modu doğrulanıyor…' : 'Kayıt modu doğrulanamadı; paneller kilitli.'}
              {hata !== null && <> <button type="button" className="ikincil kucuk" onClick={() => setDogrulamaDenemesi((n) => n + 1)}>Yeniden dene</button></>}
            </p>
          )}
          {bagli && (!kilitli || panelKuruldu) && (
            // Revizyon değişince paneller sökülmez (canlı tur 3): İş Kabul kendi revizyon kurtarmasını yapar;
            // kendi kurtarması olmayan paneller revizyon anahtarıyla aynı karede taze kurulur (eski veri atılır).
            <>
              <section id="panel-canli" role="tabpanel" aria-labelledby="sekme-canli" hidden={gizli('canli')}><CanliAkis key={`${modRev}:${String(etkinMod)}`} /></section>
              <section id="panel-gorevler" role="tabpanel" aria-labelledby="sekme-gorevler" hidden={gizli('gorevler')}><Gorevler key={modRev} terminal={gorevTerminali} gorunur={aktif('gorevler')} terminalBaska={terminalGorunumu || ayrik} terminalAyrik={terminalAyrik} /></section>
              <section id="panel-terminal" hidden={kilitli || !terminalGorunumu || ayrik}>
                <TerminalGorunumu gorunur={!kilitli && terminalGorunumu && !ayrik} claude={terminaller} kabuk={kabukSekmeleri}
                  ayirma={pencere.destekli ? { eylem: 'ayir', tikla: pencere.ayir } : undefined} />
              </section>
              <section id="panel-yetenek" role="tabpanel" aria-labelledby="sekme-yetenek" hidden={gizli('yetenek')}><KimNeYapabilir key={modRev} aktif={aktif('yetenek')} onGorevVer={yetenekGorevVer} /></section>
              <section id="panel-is-kabul" role="tabpanel" aria-labelledby="sekme-is-kabul" hidden={gizli('is-kabul')}><IsKabulKabugu onayAc={(id) => { setOneriOdagi((o) => ({ id, n: (o?.n ?? 0) + 1 })); sekmeSec('onay-kutusu'); }} tarifeAc={() => { setTarifeOdagi((n) => n + 1); sekmeSec('finans'); }} /></section>
              <section id="panel-finans" role="tabpanel" aria-labelledby="sekme-finans" hidden={gizli('finans')}><Finans key={modRev} tarifeOdagi={tarifeOdagi} aktif={aktif('finans')} onayAc={(id) => { setOneriOdagi((o) => ({ id, n: (o?.n ?? 0) + 1 })); sekmeSec('onay-kutusu'); }} /></section>
              <section id="panel-vadeler" role="tabpanel" aria-labelledby="sekme-vadeler" hidden={gizli('vadeler')}><Vadeler key={modRev} aktif={aktif('vadeler')} /></section>
              <section id="panel-onay-kutusu" role="tabpanel" aria-labelledby="sekme-onay-kutusu" hidden={gizli('onay-kutusu')}><OnayKutusu key={modRev} aktif={aktif('onay-kutusu')} onSayi={setOneriSayisi} odak={oneriOdagi} /></section>
              <section id="panel-musteriler" role="tabpanel" aria-labelledby="sekme-musteriler" hidden={gizli('musteriler')}><Musteriler key={modRev} aktif={aktif('musteriler')} onayAc={(id) => { setOneriOdagi((o) => ({ id, n: (o?.n ?? 0) + 1 })); sekmeSec('onay-kutusu'); }} /></section>
              <section id="panel-kisisel" role="tabpanel" aria-labelledby="sekme-kisisel" hidden={gizli('kisisel')}><Kisisel key={modRev} aktif={aktif('kisisel')} bolumIstegi={kisiselIstegi} onTerminal={terminalAcildi} /></section>
              <section id="panel-esleme" role="tabpanel" aria-labelledby="sekme-esleme" hidden={gizli('esleme')}><KurumEsleme key={modRev} aktif onSayi={eslemeSayisiBildir} /></section>
              <section id="panel-projeler" role="tabpanel" aria-labelledby="sekme-projeler" hidden={gizli('projeler')}><Projeler key={modRev} aktif={aktif('projeler')} odakIstegi={projeOdagi} /></section>
              <section id="panel-teslim" role="tabpanel" aria-labelledby="sekme-teslim" hidden={gizli('teslim')}><Teslim key={modRev} /></section>
              <section id="panel-su-an" role="tabpanel" aria-labelledby="sekme-su-an" hidden={gizli('su-an')}><SuAn key={modRev} aktif={aktif('su-an')} /></section>
              <section id="panel-ortamlar" role="tabpanel" aria-labelledby="sekme-ortamlar" hidden={gizli('ortamlar')}><Ortamlar key={modRev} aktif={aktif('ortamlar')} /></section>
              <section id="panel-hesaplar" role="tabpanel" aria-labelledby="sekme-hesaplar" hidden={gizli('hesaplar')}><Hesaplar key={modRev} aktif={aktif('hesaplar')} /></section>
              <section id="panel-rutinler" role="tabpanel" aria-labelledby="sekme-rutinler" hidden={gizli('rutinler')}><Rutinler key={modRev} aktif={aktif('rutinler')} /></section>
              <section id="panel-baglantilar" role="tabpanel" aria-labelledby="sekme-baglantilar" hidden={gizli('baglantilar')}><Baglantilar key={modRev} aktif={aktif('baglantilar')} /></section>
            </>
          )}
        </main>
        {bagli && kayitModu !== null && <Composer key={`${modRev}:${String(kayitModu)}`} istek={kimeIstegi} onTerminal={terminalAcildi} />}
      </div>
      {/* .uygulama dışında: sinema kipinde gizlenen kabuğa bağlı kalmaz. */}
      {paletAcik && (
        <KomutPaleti sahne={sahneAnligi?.girdi ?? null} kurumlar={kurumlar} calisanlarDahil sec={paletSec} kapat={paletKapat} />
      )}
      </KaynakSaglayici>
    </OfisBaglamiNesnesi.Provider>
  );
}
