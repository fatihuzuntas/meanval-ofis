// 3B ofis sahnesi panelin arkasında (plan §12, §13): WebGL yoksa (jsdom testleri) hiç çizilmez;
// three/R3F ayrı parça olarak yalnız sahne açıkken yüklenir. Araç çubuğu (sahne açıkken), tur kartı,
// sinema kipi ve sürükle-bırak ipucu burada; kare işi SahneIcerigi'nde.
import { Component, lazy, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { ProjeDurumDegistirSonucuSemasi, TerminalListeSonucuSemasi } from '@ofis/contracts';
import type { TerminalSahneCercevesi } from '@ofis/contracts';
import type { LayoutGirdisi } from '@ofis/yerlesim';
import { OfisBaglamiNesnesi } from '../durum/baglam.js';
import type { RpcIstemcisi } from '../durum/istemci.js';
import { useBellekKademesi } from '../durum/kaynakDurumu.js';
import type { OlayDeposu } from '../durum/olayDeposu.js';
import { useSahneDeposu } from './depo.js';
import type { UzakAmblemKaynagi } from './dom/amblem.js';
import { uzakAmblemKaynagiKur } from './dom/amblemYukle.js';
import type { OnAyar } from './mantik/kamera.js';
import { bitenKosular, oynatimBetigi } from './mantik/oynatim.js';
import type { OdaHedefi } from './mantik/odaSecimi.js';
import type { DurumIstegi } from './mantik/surukle.js';
import {
  TerminalBeklemeIzi, terminalBaslangiclari, terminalCizici, terminalHedefleri, terminalSahneBaglantisi, terminalSahneDinleyicileri, terminalSahneGirdisi,
  yenidenKurulacaklar,
  type TerminalSahneKomutu,
} from './mantik/terminalIstasyon.js';

const SahneTuvali = lazy(async () => {
  const [{ SahneTuvali }, { TerminalKarakterleri }] = await Promise.all([import('./SahneTuvali.js'), import('./TerminalKarakterleri.js')]);
  terminalCizici.kur = (kok) => new TerminalKarakterleri(kok);
  return { default: SahneTuvali };
});

export interface SahneKatmaniOzellikleri {
  /** Bilinmiyorsa (null) kayıt modu açık sayılır: ad gösterilmez. */
  readonly kayitModu: boolean;
  /** Seçili kurum; null = tümü (v4 §26.6). */
  readonly odakKurum: string | null;
  /** Host bağlantısı; yoksa (false/verilmedi) tohum ofis çizilmez, boş durum görünür. Açıkça seçilen demo çizilir. */
  readonly hostBagli?: boolean | undefined;
  /** Host `sahne.yerlesim` girdisi; bağlıyken yoksa önerilen ofis tohumu çizilir. */
  readonly girdi?: LayoutGirdisi | null;
  /** Host `sahne.yerlesim.sahip.ad`; yoksa isim tabelası kurulmaz, patron hapı genel sözcük olur. Kayıt modunda gelmez. */
  readonly sahipAdi?: string | null | undefined;
  /** Host `sahne.yerlesim.calisiyor`: canlı etkin çalışanlar (kayıt modunda yalnız `is`). */
  readonly calisiyor?: readonly string[] | undefined;
  /** Odaya tıklanınca panel hedefi (öneri 7: planlama odası → Kişisel · Bugün); yalnız kimlik taşınır. */
  readonly odaSecildi?: ((h: OdaHedefi) => void) | undefined;
}

/** Tuvale geçen bağlam: canlı olay tamponu ve 3B sürükle-bırak yazıcısı (yoksa sahne salt izler). */
export interface SahneBaglantisi {
  readonly olaylar?: OlayDeposu | undefined;
  /** Paketli olmayan kurum amblemleri için host `sahne.amblem` kaynağı (oturumda anahtar başına bir istek). */
  readonly uzakAmblem?: UzakAmblemKaynagi | undefined;
  readonly durumDegistir?: ((i: DurumIstegi) => Promise<boolean>) | undefined;
}

function webglVarMi(): boolean {
  return typeof window !== 'undefined' && typeof window.WebGL2RenderingContext === 'function';
}

const ON_AYARLAR: ReadonlyArray<{ id: OnAyar; ad: string }> = [
  { id: 'ana', ad: 'Ana ofis' },
  { id: 'ortak', ad: 'Ortak alanlar' },
];

const bosAbone = (): (() => void) => () => undefined;

/** Tamponda yeniden oynatılabilir (bitmiş) en son koşu. */
function useSonBitenKosu(olaylar: OlayDeposu | undefined): string | null {
  useSyncExternalStore(olaylar?.surumAbonesi ?? bosAbone, () => olaylar?.surum ?? 0);
  return olaylar ? (bitenKosular(olaylar.olaylar)[0] ?? null) : null;
}

/** Üst bardaki sabit Sahne anahtarı (kabuk/UstBar): sahne kapalıyken de hep aynı yerde. WebGL yoksa çizilmez. */
export function SahneAnahtari() {
  const [webgl] = useState(webglVarMi);
  const acik = useSahneDeposu((s) => s.acik);
  const ac = useSahneDeposu((s) => s.ac);
  if (!webgl) return null;
  return (
    <button type="button" className="ikincil kucuk sahne-anahtari" aria-pressed={acik} title="3B ofis sahnesini aç ya da kapat" onClick={() => ac(!acik)}>
      Sahne
    </button>
  );
}

/**
 * Sahne araçları kabuğun (üst bar + grup + sekme satırı) altına oturur: kabuk yüksekliği sekme sayısıyla ve pencere
 * genişliğiyle değişir, sabit üst değer sekme satırının üstüne biniyordu. Alt kenar CSSOM ile `--kabuk-alt`a yazılır.
 */
function useKabukAltiniIzle(): void {
  useEffect(() => {
    const kabuk = document.querySelector<HTMLElement>('.uygulama > .sekme-cubugu');
    if (kabuk === null || typeof ResizeObserver === 'undefined') return;
    const kok = document.documentElement;
    const guncelle = (): void => {
      kok.style.setProperty('--kabuk-alt', `${Math.ceil(kabuk.getBoundingClientRect().bottom)}px`);
    };
    guncelle();
    const izci = new ResizeObserver(guncelle);
    izci.observe(kabuk);
    const ustBar = document.querySelector<HTMLElement>('.uygulama > .ust-bar');
    if (ustBar !== null) izci.observe(ustBar);
    return () => {
      izci.disconnect();
      kok.style.removeProperty('--kabuk-alt');
    };
  }, []);
}

/** Sahne açıkken araç çubuğu (plan §13): durum özeti, ön ayarlar, gündüz/akşam, sinema; seyrek olanlar "Diğer"de. */
export function SahneAraclari({ olaylar }: { readonly olaylar: OlayDeposu | undefined }) {
  const d = useSahneDeposu();
  useKabukAltiniIzle();
  const sonKosu = useSonBitenKosu(olaylar);
  const oynat = (): void => {
    if (d.oynatimCalisiyor) {
      d.demoDurdur();
      return;
    }
    if (!olaylar || sonKosu === null) return;
    d.oynat(oynatimBetigi(olaylar.olaylar, sonKosu));
  };
  const parcalar = [
    ...(d.calisan > 0 ? [`${d.calisan} kişi çalışıyor`] : []), ...(d.limitte > 0 ? [`${d.limitte} kişi limit bekliyor`] : []),
  ];
  const durum = parcalar.length === 0 ? 'Herkes oturuyor' : parcalar.join(' · ');
  if (d.sinema) {
    return (
      <div className="sahne-araclari sinema-arac" role="toolbar" aria-label="Sinema">
        <button type="button" className="kucuk ikincil" onClick={() => d.sinemaDegistir(false)}>Sinemadan çık (Esc)</button>
      </div>
    );
  }
  if (!d.acik) return null;
  return (
    <div className="sahne-araclari" role="toolbar" aria-label="Ofis sahnesi">
      <span className="sahne-ozet" aria-live="polite" data-calisan={d.calisan}>
        <span className={d.calisan > 0 ? 'sahne-nokta canli' : 'sahne-nokta'} aria-hidden="true" />
        <span>{durum}</span>
        {d.uygulama > 0 && <span className="sahne-uygulama">▶ {d.uygulama} uygulama</span>}
      </span>
      <span className="sahne-ayrac" aria-hidden="true" />
      {ON_AYARLAR.map((o) => (
        <button key={o.id} type="button" className="kucuk ikincil" aria-pressed={d.onAyar === o.id} onClick={() => d.onAyarSec(o.id)}>{o.ad}</button>
      ))}
      <span className="sahne-ayrac" aria-hidden="true" />
      <button type="button" className="kucuk ikincil" data-sahne-aksam="" aria-pressed={d.aksam} onClick={d.aksamDegistir}>
        {d.aksam ? 'Akşam' : 'Gündüz'}
      </button>
      <button type="button" className="kucuk ikincil" data-sahne-sinema="" onClick={() => d.sinemaDegistir(true)}>Sinema</button>
      {d.demoCalisiyor && <button type="button" className="kucuk" data-sahne-demo="" onClick={d.demoDurdur}>Demoyu durdur</button>}
      <button type="button" className="kucuk ikincil" popoverTarget="sahne-diger">Diğer</button>
      <div id="sahne-diger" className="sahne-diger" popover="auto">
        <button
          type="button" className="kucuk ikincil" data-sahne-oynatim="" disabled={!d.oynatimCalisiyor && sonKosu === null}
          title="Biten son koşuyu x8 yeniden oynatır; yeni olay yazmaz" onClick={oynat}
        >
          {d.oynatimCalisiyor ? 'Oynatımı durdur' : 'Son koşu x8'}
        </button>
        <button type="button" className="kucuk ikincil" aria-pressed={d.kisaEtiket} onClick={d.kisaEtiketDegistir}>Kısa etiket</button>
      </div>
    </div>
  );
}

/** Kart yalnız üretildiği kayıt modunda çizilir: mod değiştiği karede eski adlar görünmez. */
function TurKartiGorunumu({ kayitModu }: { readonly kayitModu: boolean }) {
  const tur = useSahneDeposu((s) => s.tur);
  if (tur === null || tur.kayitModu !== kayitModu) return null;
  return (
    <div className="sahne-tur-karti" role="status" aria-live="polite">
      <div className="sahne-tur-ust"><strong>{tur.baslik}</strong><span>{tur.indeks + 1}/{tur.toplam}</span></div>
      <p>{tur.cumle}</p>
      <small>Esc ile turu kes</small>
    </div>
  );
}

/** Bulgu P2-10: bağlantısızken tohum ofis gerçekmiş gibi görünmesin; demo yalnız açık seçimle. */
function BaglantisizGorunum() {
  const demoBaslat = useSahneDeposu((s) => s.demoBaslat);
  return (
    <div className="sahne-bos" role="status">
      <strong>Host bağlantısı yok</strong>
      <p>Ofis, host'a bağlanınca gerçek yerleşimiyle çizilir.</p>
      <button type="button" className="kucuk ikincil" onClick={demoBaslat}>Demo ofisi göster</button>
    </div>
  );
}

function SuruklemeIpucuGorunumu() {
  const s = useSahneDeposu((d) => d.surukleme);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current && s) ref.current.style.transform = `translate3d(${s.x + 14}px, ${s.y + 14}px, 0)`;
  }, [s]);
  if (s === null) return null;
  return (
    <div ref={ref} className="sahne-surukle" data-hedef={s.hedef === null ? 'yok' : 'var'} aria-hidden="true">
      {s.ad} → {s.hedef ?? 'buraya bırakılamaz'}
    </div>
  );
}

/** Sahne hatası paneli düşürmez: tuval kaldırılır, panel çalışmaya devam eder. */
class SahneSiniri extends Component<{ readonly children: ReactNode }, { readonly hata: boolean }> {
  override state = { hata: false };

  static getDerivedStateFromError(): { hata: boolean } {
    return { hata: true };
  }

  override componentDidCatch(e: unknown): void {
    console.error('[sahne] çizilemedi', e);
  }

  override render(): ReactNode {
    return this.state.hata ? null : this.props.children;
  }
}

/** Sinema kipinde chrome (üst bar, sekmeler, panel) tamamen gizlenir; kök sınıfla (M12 kabul 2). */
export function sinemaSinifiUygula(kok: HTMLElement, acik: boolean): void {
  kok.classList.toggle('sahne-sinema', acik);
}

const TERMINAL_BEKLEYEN_SINIRI = 64;
/** Kaçan durum çerçevesine karşı canlı terminal varken liste uzlaştırma aralığı. */
const TERMINAL_UZLASTIRMA_MS = 60_000;

function useTerminalSahnesi(dinlenecek: boolean, istemci: RpcIstemcisi | undefined): void {
  useLayoutEffect(() => {
    if (!dinlenecek || !istemci || !window.ofis.terminalDinle) return;
    let etkin = true;
    let yukleniyor = false;
    let yeniden = false;
    let hedefler = new Map<string, string>();
    let bekleyen: TerminalSahneCercevesi[] = [];
    let uzlastirma: ReturnType<typeof setInterval> | undefined;
    // Ekrandaki '!' izi ve liste beklenirken kare alan terminaller (uzlaştırma için).
    const bekleme = new TerminalBeklemeIzi();
    const kareAlanlar = new Set<string>();
    const gonder = (komut: TerminalSahneKomutu): void => {
      bekleme.uygula(komut);
      for (const dinle of terminalSahneDinleyicileri) dinle(komut);
    };
    const uygula = (cerceve: TerminalSahneCercevesi): boolean => {
      const girdi = terminalSahneGirdisi(cerceve, hedefler, !etkin);
      if (girdi) {
        kareAlanlar.add(girdi.termId);
        gonder(girdi);
      }
      return girdi !== undefined;
    };
    // Zamanlayıcı yalnız etkin sahnede ve canlı terminal varken kurulur.
    const zamanla = (): void => {
      const gerekli = etkin && hedefler.size > 0;
      if (gerekli && uzlastirma === undefined) uzlastirma = setInterval(() => { void yenile(); }, TERMINAL_UZLASTIRMA_MS);
      else if (!gerekli && uzlastirma !== undefined) {
        clearInterval(uzlastirma);
        uzlastirma = undefined;
      }
    };
    const durdur = (): void => {
      if (!etkin) return;
      etkin = false;
      hedefler.clear();
      zamanla();
      bekleyen = [];
      gonder(null);
    };
    const yenile = async (): Promise<void> => {
      if (yukleniyor) { yeniden = true; return; }
      yukleniyor = true;
      do {
        yeniden = false;
        kareAlanlar.clear();
        const sonuc = await istemci.cagir('terminal.liste', {}, TerminalListeSonucuSemasi);
        if (!etkin) return;
        if (yeniden) continue;
        if (sonuc?.ok) {
          const yeni = terminalHedefleri(sonuc.veri);
          for (const termId of hedefler.keys()) if (!yeni.has(termId)) gonder({ termId });
          // Kaçan kareyle '!' çelişen bilinen terminal kaldırılıp özetten yeniden kurulur.
          const bilinen = new Map(hedefler);
          for (const termId of yenidenKurulacaklar(sonuc.veri, hedefler, bekleme.bekleyenler(), kareAlanlar)) {
            gonder({ termId });
            bilinen.delete(termId);
          }
          for (const girdi of terminalBaslangiclari(sonuc.veri, bilinen)) gonder(girdi);
          hedefler = yeni;
          zamanla();
        }
        for (const kare of bekleyen) uygula(kare);
        bekleyen = [];
      } while (yeniden);
      yukleniyor = false;
    };
    const revBirak = istemci.modRevDinle(durdur);
    const birak = window.ofis.terminalDinle((cerceve) => {
      if (!etkin || cerceve.tur === 'terminal.veri') return;
      if (cerceve.modRev !== undefined && !istemci.kabulEt(cerceve.modRev)) return;
      if (!etkin) return;
      if (cerceve.tur === 'terminal.durum') {
        if (cerceve.durum !== 'canli') {
          hedefler.delete(cerceve.termId);
          zamanla();
          bekleyen = bekleyen.filter((kare) => kare.termId !== cerceve.termId);
          gonder({ termId: cerceve.termId });
        }
        void yenile();
      } else if (!uygula(cerceve)) {
        if (bekleyen.length === TERMINAL_BEKLEYEN_SINIRI) bekleyen.shift();
        bekleyen.push(cerceve);
        if (!yukleniyor) void yenile();
      }
    });
    // Çizici sonradan bağlanırsa (tembel yükleme, yeni denetçi) bütün canlı oturumlar yeniden başlatılır.
    const baglandi = (): void => {
      if (!etkin) return;
      hedefler = new Map();
      void yenile();
    };
    terminalSahneBaglantisi.yenile = baglandi;
    void yenile();
    return () => {
      if (terminalSahneBaglantisi.yenile === baglandi) delete terminalSahneBaglantisi.yenile;
      durdur(); revBirak(); birak();
    };
  }, [dinlenecek, istemci]);
}

export function SahneKatmani(p: SahneKatmaniOzellikleri) {
  const [webgl] = useState(webglVarMi);
  const acik = useSahneDeposu((s) => s.acik);
  const sinema = useSahneDeposu((s) => s.sinema);
  const aksam = useSahneDeposu((s) => s.aksam);
  const demo = useSahneDeposu((s) => s.demoCalisiyor);
  const baglam = useContext(OfisBaglamiNesnesi);
  const goster = webgl && acik;
  const tuval = p.hostBagli === true || demo;
  const istemci = baglam?.istemci;
  // Bellek kritik: tuval (WebGL bağlamı) sökülür, yerinde not; kademe düşünce yeniden kurulur.
  const bellekKritik = useBellekKademesi() === 'kritik';
  useTerminalSahnesi(goster && p.hostBagli === true && !p.kayitModu && baglam?.modDogrulandi !== false, istemci);

  useEffect(() => {
    const kok = document.documentElement;
    kok.classList.toggle('sahne-acik', goster);
    return () => kok.classList.remove('sahne-acik');
  }, [goster]);
  useEffect(() => {
    sinemaSinifiUygula(document.documentElement, sinema && goster);
    return () => sinemaSinifiUygula(document.documentElement, false);
  }, [sinema, goster]);
  useEffect(() => {
    document.documentElement.classList.toggle('sahne-aksam', aksam);
  }, [aksam]);
  // Esc: önce tanıtım turunu keser, sonra sinemadan çıkar (plan §12.8).
  useEffect(() => {
    const tus = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && useSahneDeposu.getState().kacis()) e.preventDefault();
    };
    window.addEventListener('keydown', tus);
    return () => window.removeEventListener('keydown', tus);
  }, []);

  const durumDegistir = istemci
    ? async (i: DurumIstegi): Promise<boolean> => {
      const s = await istemci.cagir('proje.durumDegistir', { projeId: i.projeId, durum: i.durum, oncekiDurum: i.oncekiDurum }, ProjeDurumDegistirSonucuSemasi);
      return s !== null && s.ok && s.veri.degisti;
    }
    : undefined;

  const uzakAmblem = useMemo(() => (istemci ? uzakAmblemKaynagiKur(istemci) : undefined), [istemci, p.hostBagli, p.kayitModu]);

  if (!webgl) return null;
  return (
    <>
      {goster && (
        <div className="sahne-katmani">
          {tuval && bellekKritik ? (
            <div className="sahne-bos" role="status"><strong>Bellek kritik: sahne duraklatıldı</strong>
              <p>Bellek rahatlayınca ofis yeniden çizilir.</p></div>
          ) : tuval ? (
            <SahneSiniri>
              <Suspense fallback={null}>
                <SahneTuvali {...p} olaylar={baglam?.olaylar} durumDegistir={durumDegistir} uzakAmblem={uzakAmblem} />
              </Suspense>
            </SahneSiniri>
          ) : <BaglantisizGorunum />}
        </div>
      )}
      {goster && <SahneAraclari olaylar={baglam?.olaylar} />}
      {goster && tuval && <TurKartiGorunumu kayitModu={p.kayitModu} />}
      {goster && tuval && <SuruklemeIpucuGorunumu />}
    </>
  );
}
