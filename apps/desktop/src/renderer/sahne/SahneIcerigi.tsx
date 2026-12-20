// Tuval içi: kare işi tek `useFrame` (öncelik 0) + çizim ve etiket projektörü `useFrame(…, 1)`.
// Durum ref'lerde tutulur; React yalnız bağlanırken ve ön ayar/kayıt modu değişince çalışır.
import { CameraControls } from '@react-three/drei/core/CameraControls.js';
import type { CameraControlsImpl } from '@react-three/drei/core/CameraControls.js';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { Vector3 } from 'three';
import demoBetigi from '../../../../../fixtures/demo/tanitim.jsonl?raw';
import { SahneDenetcisi } from './denetci.js';
import { useSahneDeposu } from './depo.js';
import { amblemDokulariYukle } from './dom/amblemYukle.js';
import { dokulariUret, patronEtiketi } from './dom/doku.js';
import { KameraKipleri, SINEMA_MESAFE } from './kameraKipleri.js';
import type { KameraBaglami } from './kameraKipleri.js';
import type { Dikdortgen } from '@ofis/yerlesim';
import { OYNATIM_HIZI } from './mantik/oynatim.js';
import { EtiketKatmani } from './dom/etiketKatmani.js';
import { binaSiniri, cakismaCoz, odaKapisi, odakOdasi } from './mantik/cakisma.js';
import type { EkranNoktasi } from './mantik/cakisma.js';
import { etiketPlani } from './mantik/etiket.js';
import { GecmisAyirici } from './mantik/gecmisOlay.js';
import type { Etiket, EtiketHedefi } from './mantik/etiket.js';
import { enUzakMesafe, onAyarSiniri, payliKadraj, TUR_KARTI_PAYI_PX } from './mantik/kamera.js';
import type { OnAyar } from './mantik/kamera.js';
import { KareOlcer, ozetMetni } from './mantik/olcum.js';
import { kameraAnahtari, planKarari } from './mantik/planZamani.js';
import { KUTUP_MAX, KUTUP_MIN, NEFES_FPS } from './mantik/sabitler.js';
import { dprSec, kareKipi, nefesAraligiMs } from './mantik/zamanlama.js';
import type { SahneBaglantisi, SahneKatmaniOzellikleri } from './SahneKatmani.js';
import { useSurukleBirak } from './surukleme.js';
import { useOdaTiklama } from './odaTiklama.js';

interface Ozellikler extends SahneKatmaniOzellikleri, SahneBaglantisi {
  readonly etiketKabi: RefObject<HTMLDivElement | null>;
  readonly olcum: RefObject<HTMLOutputElement | null>;
}

const OLCUM_YAZ_MS = 500;
const OZET_YAZ_MS = 400;
const hedefV = new Vector3();
const noktaV = new Vector3();
const izdusumV = new Vector3();

/** Sağ panelin (sekme içeriği) genişliği: sahnenin odak kaydırması için. */
function panelGenisligi(): number {
  const kok = document.documentElement.classList;
  if (!kok.contains('sahne-acik') || kok.contains('sahne-sinema')) return 0;
  const el = document.querySelector('.uygulama > main');
  return el instanceof HTMLElement ? el.offsetWidth : 0;
}

export function SahneIcerigi(p: Ozellikler) {
  const { scene, invalidate, size, setDpr } = useThree();
  const kontrol = useRef<CameraControlsImpl | null>(null);
  const denetci = useRef<SahneDenetcisi | null>(null);
  const katman = useRef<EtiketKatmani | null>(null);
  const olcer = useRef(new KareOlcer());
  const girdiRef = useRef(p.girdi ?? null);
  girdiRef.current = p.girdi ?? null;
  const sahipRef = useRef(p.sahipAdi ?? null);
  sahipRef.current = p.sahipAdi ?? null;
  const uzakAmblemRef = useRef(p.uzakAmblem);
  uzakAmblemRef.current = p.uzakAmblem;
  const calisiyorRef = useRef(p.calisiyor);
  calisiyorRef.current = p.calisiyor;
  const durumDegistir = useRef(p.durumDegistir);
  durumDegistir.current = p.durumDegistir;
  const kipler = useRef<KameraKipleri | null>(null);
  kipler.current ??= new KameraKipleri();
  useSurukleBirak({ denetci, kontrol, durumDegistir, kayitModu: p.kayitModu });
  const odaSecildi = useRef(p.odaSecildi);
  odaSecildi.current = p.odaSecildi;
  useOdaTiklama({ denetci, kayitModu: p.kayitModu, secildi: odaSecildi });
  const durum = useRef({
    odakta: document.hasFocus(), gorunur: document.visibilityState === 'visible', aktif: true,
    sonPlan: 0, planKamerasi: null as string | null, sonPlanSurum: -1, sonOlcumYaz: 0, sonDemo: useSahneDeposu.getState().demoIstegi,
    sonDurdur: useSahneDeposu.getState().demoDurdurIstegi, nefes: null as ReturnType<typeof setInterval> | null,
    kayitModu: p.kayitModu, odakKurum: p.odakKurum, planGecersiz: true, demoBildirilen: false, kareBas: 0,
    sonOynatim: useSahneDeposu.getState().oynatimIstegi, oynatimBildirilen: false, sonOzet: 0,
  });

  /** Kare kipine göre bir sonraki kareyi ister ya da nefes zamanlayıcısını kurar/söker. */
  const planla = useRef(() => {
    const d = durum.current;
    const kip = kareKipi({ odakta: d.odakta, gorunur: d.gorunur, aktif: d.aktif, nefesFps: NEFES_FPS });
    if (kip === 'nefes' && d.nefes === null) {
      const ara = nefesAraligiMs(NEFES_FPS);
      if (ara !== null) d.nefes = setInterval(() => invalidate(), ara);
    } else if (kip !== 'nefes' && d.nefes !== null) {
      clearInterval(d.nefes);
      d.nefes = null;
    }
    if (kip === 'surekli') invalidate();
  });

  // Denetçi ve etiket katmanı: bağlanınca kurulur, ayrılınca bırakılır (StrictMode'da iki kez güvenli).
  useEffect(() => {
    const d = new SahneDenetcisi({
      kayitModu: durum.current.kayitModu, dokular: (k) => dokulariUret(k, sahipRef.current), patronEtiketi: (k) => patronEtiketi(k, sahipRef.current),
      amblemDokulari: (anahtarlar, k, sinyal) => amblemDokulariYukle(anahtarlar, k, sinyal, uzakAmblemRef.current), cizimIste: invalidate,
      kedi: true,
    });
    d.girdiAyarla(girdiRef.current, calisiyorRef.current);
    // Boşta jestleri yalnız azaltılmış hareket tercihi yokken; akşam, elle değiştirilmediyse yerel saatten.
    d.ortamJestleri = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    useSahneDeposu.getState().aksamOtomatik();
    d.isikAyarla(useSahneDeposu.getState().aksam ? 'aksam' : 'gunduz');
    denetci.current = d;
    scene.add(d.kok);
    const kap = p.etiketKabi.current;
    const k = kap ? new EtiketKatmani(kap) : null;
    katman.current = k;
    durum.current.planGecersiz = true;
    invalidate();
    return () => {
      scene.remove(d.kok);
      d.birak();
      k?.birak();
      denetci.current = null;
      katman.current = null;
    };
  }, [scene, invalidate, p.etiketKabi]);

  // Odak ve görünürlük: odak dışı ve gizli pencerede 0 fps (plan §12.9).
  useEffect(() => {
    const d = durum.current;
    const guncelle = (e?: Event) => {
      d.odakta = e?.type === 'blur' ? false : e?.type === 'focus' ? true : document.hasFocus();
      d.gorunur = document.visibilityState === 'visible';
      planla.current();
    };
    window.addEventListener('focus', guncelle);
    window.addEventListener('blur', guncelle);
    document.addEventListener('visibilitychange', guncelle);
    guncelle();
    return () => {
      window.removeEventListener('focus', guncelle);
      window.removeEventListener('blur', guncelle);
      document.removeEventListener('visibilitychange', guncelle);
      if (d.nefes !== null) clearInterval(d.nefes);
      d.nefes = null;
    };
  }, []);

  // Canlı host olayları sahne yönetmenine (yalnız canlı kipte; demo/oynatım sürerken yok sayılır). Yeniden
  // abonelikte geri okunan olay animasyonsuz işlenir (canlı tur bulgu 21).
  const gecmis = useRef(new GecmisAyirici());
  useEffect(() => p.olaylar?.dinle((o) => {
    denetci.current?.olayGonder(o, gecmis.current.gecmisMi(o, Date.now()));
    durum.current.planGecersiz = true;
    invalidate();
  }), [p.olaylar, invalidate]);

  // Gündüz/akşam: ışık ve statik gölge bir kez (M8 kabul 2).
  const aksam = useSahneDeposu((s) => s.aksam);
  useEffect(() => {
    denetci.current?.isikAyarla(aksam ? 'aksam' : 'gunduz');
    invalidate();
  }, [aksam, invalidate]);

  // Host yerleşim girdisi ve anlık çalışan listesi gelince/değişince sahne güncellenir; yoksa tohum.
  useEffect(() => {
    durum.current.planGecersiz = true;
    denetci.current?.girdiAyarla(p.girdi ?? null, p.calisiyor);
    invalidate();
  }, [p.girdi, p.calisiyor, p.sahipAdi, invalidate]);

  useEffect(() => {
    durum.current.kayitModu = p.kayitModu;
    durum.current.odakKurum = p.odakKurum;
    durum.current.planGecersiz = true;
    // Normale dönüşte mod etkisinden önce gelmiş (doğrulanmış normal abonelik) olaylar yeni modele işlenir (YB2).
    denetci.current?.kayitModuAyarla(p.kayitModu, p.olaylar?.olaylar);
    invalidate();
  }, [p.kayitModu, p.odakKurum, p.olaylar, invalidate]);

  // Kamera: ön ayar, kurum odağı, pencere boyutu; en uzak mesafe yerleşimden.
  // Dikdörtgeni panelin kapatmadığı alana sığdırır; odak kaydırması kadrajın mesafesinden (tur durakları da).
  const kadrajaGit = useRef((s: Dikdortgen, gecis: boolean, kartPayi = false) => {
    const c = kontrol.current;
    const d = denetci.current;
    if (!c || !d) return;
    const panel = panelGenisligi();
    const h = Math.max(1, window.innerHeight);
    const { kadraj: k, odak } = payliKadraj(s, window.innerWidth, h, panel, kartPayi ? TUR_KARTI_PAYI_PX : 0);
    c.maxDistance = Math.max(enUzakMesafe(d.yerlesim, Math.max(1, window.innerWidth - panel) / h), k.mesafe);
    void c.setLookAt(k.konum[0], k.konum[1], k.konum[2], k.hedef[0], k.hedef[1], k.hedef[2], gecis);
    void c.setFocalOffset(odak[0], odak[1], 0, gecis);
    invalidate();
  });
  const kameraUygula = useRef((onAyar: OnAyar, gecis: boolean) => {
    const d = denetci.current;
    if (d) kadrajaGit.current(onAyarSiniri(d.yerlesim, onAyar), gecis);
  });
  const kameraBaglami = useRef<KameraBaglami>({
    odakla: (s, kartPayi) => kadrajaGit.current(s, true, kartPayi === true),
    geriDon: () => kameraUygula.current(useSahneDeposu.getState().onAyar, true),
    sinemaGir: () => {
      const c = kontrol.current;
      if (!c) return;
      void c.setFocalOffset(0, 0, 0, true);
      void c.dollyTo(SINEMA_MESAFE, true);
    },
  });
  const onAyar = useSahneDeposu((s) => s.onAyar);
  const onAyarIstegi = useSahneDeposu((s) => s.onAyarIstegi);
  useEffect(() => {
    kameraUygula.current(onAyar, onAyarIstegi > 0);
  }, [onAyar, onAyarIstegi]);
  // Kurum seçilince o kanadın ön ayarı (v4 §26.5); "Tümü"ne dönünce seçili ön ayar.
  const ilkOdak = useRef(true);
  useEffect(() => {
    const ilk = ilkOdak.current;
    ilkOdak.current = false;
    if (ilk && p.odakKurum === null) return;
    kameraUygula.current(p.odakKurum === null ? useSahneDeposu.getState().onAyar : `kanat:${p.odakKurum}`, !ilk);
  }, [p.odakKurum]);
  useEffect(() => {
    setDpr(dprSec(size.width, size.height, window.devicePixelRatio));
    kameraUygula.current(useSahneDeposu.getState().onAyar, false);
  }, [size.width, size.height, setDpr]);
  useEffect(() => useSahneDeposu.subscribe(() => {
    durum.current.planGecersiz = true;
    invalidate();
  }), [invalidate]);

  // Kare işi (öncelik 0): demo istekleri, sahne saati, karakter matrisleri, gölge.
  useFrame((state, delta) => {
    const z = durum.current;
    z.kareBas = performance.now();
    const d = denetci.current;
    if (!d) return;
    const st = useSahneDeposu.getState();
    if (st.demoIstegi !== z.sonDemo) {
      z.sonDemo = st.demoIstegi;
      d.demoBaslat(demoBetigi, st.demoHiz);
      olcer.current.sifirla();
      z.demoBildirilen = true;
    }
    if (st.demoDurdurIstegi !== z.sonDurdur) {
      z.sonDurdur = st.demoDurdurIstegi;
      d.demoDurdur();
    }
    if (st.oynatimIstegi !== z.sonOynatim) {
      z.sonOynatim = st.oynatimIstegi;
      // Biten koşunun x8 yeniden oynatımı: yalnız yönetmene verilir, olay yazılmaz (M12 kabul 3).
      if (st.oynatimBetigi !== null) d.oynatimBaslat(st.oynatimBetigi, OYNATIM_HIZI);
      z.oynatimBildirilen = true;
    }
    if (d.kip === 'demo' && d.demoCalisiyor) d.hizAyarla(st.demoHiz);
    const surum = d.surum;
    const ms = delta * 1000;
    z.aktif = d.adim(ms);
    const c = kontrol.current;
    if (c && kipler.current?.kare(ms, d, c, kameraBaglami.current)) z.aktif = true;
    if (d.surum !== surum) z.planGecersiz = true;
    if (d.golgeAl()) state.gl.shadowMap.needsUpdate = true;
    // Demo bitip denetçi canlı kipe dönünce (ya da durdurulunca) düğme güncellenir.
    if (z.demoBildirilen && d.kip !== 'demo') {
      z.demoBildirilen = false;
      st.demoDurumu(false);
      // Geliştirmede main bu satırı günlüğe yazar (ölçüm kaydı, plan §12.9).
      console.info(`[sahne-olcum] demo bitti · ${ozetMetni(olcer.current.ozet())}`);
    }
    if (z.oynatimBildirilen && d.kip !== 'oynatim') {
      z.oynatimBildirilen = false;
      st.oynatimDurumu(false);
    }
    const simdi = performance.now();
    if (simdi - z.sonOzet > OZET_YAZ_MS) {
      z.sonOzet = simdi;
      const o = d.ozet();
      st.ozetAyarla(o.calisan, o.uygulama, o.limitte);
    }
  });

  // Çizim + etiket projektörü (öncelik 1: kamera denetiminden sonra; sürüklemede titreme yok).
  useFrame((state) => {
    const d = denetci.current;
    state.gl.render(state.scene, state.camera);
    const info = state.gl.info.render;
    const k = katman.current;
    const c = kontrol.current;
    const z = durum.current;
    const simdi = performance.now();
    if (d && k && c) {
      const st = useSahneDeposu.getState();
      const kameraNo = kameraAnahtari(state.camera.matrixWorld.elements, state.camera.projectionMatrix.elements, state.size.width, state.size.height);
      const karar = planKarari({ gecersiz: z.planGecersiz, sonPlan: z.sonPlan, planKamerasi: z.planKamerasi }, simdi, kameraNo);
      // Kısılan karede kamera plandan beri değiştiyse bir kare daha: hareket bitince son plan güncel kameradan.
      if (karar.kareIste) invalidate();
      if (karar.planla) {
        c.getTarget(hedefV);
        const plan = etiketPlani({
          yerlesim: d.yerlesim, adlar: d.adlar, karakterler: d.karakterDurumlari(), ekler: d.ekler(), patron: d.patronEki(),
          odakKurum: z.odakKurum, kameraHedef: { x: hedefV.x, z: hedefV.z }, kameraMesafe: c.distance, kisaEtiket: st.kisaEtiket,
        });
        // Ekran uzayında çakışma: öncelikli hap yerleşir, çakışan kısalır/gizlenir, odak dışı oda toplanır.
        const { width: w, height: h } = state.size;
        const ekran = (e: Etiket): EkranNoktasi | null => {
          const n = e.hedef.tur === 'karakter' ? d.basNoktasi(e.hedef.id) : izdusumV.set(e.hedef.x, e.hedef.y, e.hedef.z);
          if (!n) return null;
          izdusumV.copy(n).project(state.camera);
          if (!(izdusumV.z < 1) || Math.abs(izdusumV.x) > 1.15 || Math.abs(izdusumV.y) > 1.15) return null;
          return { x: (izdusumV.x * 0.5 + 0.5) * w, y: (-izdusumV.y * 0.5 + 0.5) * h };
        };
        // Bina sınırı: uzak üst görünümde hap dış duvarın dışına taşmasın (köşe kamera arkasındaysa sınır yok).
        const izdus = (x: number, y: number, z: number): EkranNoktasi | null => {
          izdusumV.set(x, y, z).project(state.camera);
          return izdusumV.z < 1 ? { x: (izdusumV.x * 0.5 + 0.5) * w, y: (-izdusumV.y * 0.5 + 0.5) * h } : null;
        };
        k.planUygula(cakismaCoz(plan, {
          ekran, odakOda: odakOdasi(d.yerlesim, { x: hedefV.x, z: hedefV.z }), oda: odaKapisi(d.yerlesim, (id) => d.adlar.oda(id)),
          sinir: binaSiniri(d.yerlesim, izdus),
        }));
        z.sonPlan = simdi;
        z.planKamerasi = kameraNo;
        z.planGecersiz = false;
      }
      k.yansit(state.camera, state.size.width, state.size.height, (h: EtiketHedefi) => (
        h.tur === 'karakter' ? d.basNoktasi(h.id) : noktaV.set(h.x, h.y, h.z)
      ));
    }
    olcer.current.kaydet(simdi, info.calls, info.triangles, k?.kullanilan ?? 0, performance.now() - z.kareBas);
    const cikti = p.olcum.current;
    if (cikti && simdi - z.sonOlcumYaz > OLCUM_YAZ_MS) {
      z.sonOlcumYaz = simdi;
      const acik = useSahneDeposu.getState().olcumAcik;
      cikti.hidden = !acik;
      const o = olcer.current.ozet();
      cikti.dataset['cizim'] = String(o.enCokCizim);
      cikti.dataset['ucgen'] = String(o.enCokUcgen);
      cikti.dataset['etiket'] = String(o.enCokEtiket);
      cikti.dataset['p95'] = o.p95Ms === null ? '' : o.p95Ms.toFixed(2);
      cikti.dataset['p95Is'] = o.p95IsMs === null ? '' : o.p95IsMs.toFixed(2);
      cikti.dataset['kare'] = String(o.kare);
      if (acik) cikti.textContent = `${ozetMetni(o)} · dpr ${state.viewport.dpr} · ${state.size.width}×${state.size.height}`;
    }
    planla.current();
  }, 1);

  return (
    <CameraControls
      ref={kontrol}
      makeDefault
      minPolarAngle={KUTUP_MIN}
      maxPolarAngle={KUTUP_MAX}
      minDistance={4}
      dollyToCursor
      smoothTime={0.25}
    />
  );
}
