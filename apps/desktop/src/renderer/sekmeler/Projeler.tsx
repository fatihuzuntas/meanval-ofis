import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  EnvanterListeSonucuSemasi, EnvanterSenkronSonucuSemasi, IpucuYanitlaSonucuSemasi, PROJE_DURUMLARI,
  ProjeDurumDegistirSonucuSemasi, ProjeDurumuSemasi, ProjePanoSonucuSemasi, ProjeUzlastirmaSonucuSemasi,
  type IpucuYanitlaParams, type PanoBaglantiTuru, type ProjeDurumu, type ProjeUzlastirmaSatiri,
} from '@ofis/contracts';
import { useModRev, useOfis, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { AramaKutusu } from '../ortak/AramaKutusu.js';
import { aramaAktifMi, aramaSuz } from '../ortak/arama.js';
import { zamanMetni } from '../ortak/bicim.js';
import { TUMU } from '../ortak/kurumlar.js';
import './projeler/projeler.css';
import { BosDurum, Yukleniyor } from '../tasarim/Durum.js';
import { CalistirKarti } from './projeler/CalistirKarti.js';
import { CanliSatiri } from './projeler/CanliSatiri.js';
import { CoolifyBagiSatiri } from './projeler/CoolifyBagiSatiri.js';
import { KlasorSatiri } from './projeler/KlasorSatiri.js';
import { ProjeDefteri } from './projeler/ProjeDefteri.js';
import { IpucuKarti } from './projeler/IpucuKarti.js';
import { SenkronDurumu } from './projeler/SenkronDurumu.js';
import { UzlastirmaRozetleri, uzlastirmaSatiriBul } from './projeler/UzlastirmaRozetleri.js';
import { kartAramaAlanlari } from './projeler/aramaAlanlari.js';
import { DURUM_ADLARI, kartlariBirlestir, type PanoKarti } from './projeler/pano.js';

const TASIMA_TURU = 'application/x-ofis-proje';
const ATANMAMIS = 'atanmamis';
/** Palet dış odak isteği: sayac her yeni istekte artar. */
export interface OdakIstegi { projeId: string; sayac: number }
// Sekme değişince Pano yeniden kurulur; işlenmiş istek bir daha tetiklenmesin diye modül düzeyinde tutulur.
let islenenSayac = 0;

function Kart({ kart, vurgu, kurum, gizli, uzlastirma, mesgul, yenile, panoYenile, tasi, baglantiAc, surukle, birak }: {
  kart: PanoKarti;
  vurgu: boolean;
  uzlastirma: ProjeUzlastirmaSatiri | null;
  kurum: { ad: string; renk: string | null } | undefined;
  gizli: boolean;
  mesgul: boolean;
  yenile(): void;
  panoYenile(): void;
  tasi(k: PanoKarti, d: ProjeDurumu): void;
  baglantiAc(k: PanoKarti, tur: PanoBaglantiTuru): void;
  surukle(k: PanoKarti, e: DragEvent): void;
  birak(): void;
}) {
  const satir = kart.envanter;
  const sonCommit = kart.sonCommit;
  const sonGonderim = satir?.pushedAt ? Date.parse(satir.pushedAt) : NaN;
  const bitis = kart.geciciBitis === null ? NaN : Date.parse(kart.geciciBitis);
  const [defterAcik, setDefterAcik] = useState(false);
  return (
    <li className={`kart pano-karti${vurgu ? ' pano-vurgu' : ''}`} draggable={kart.tasinabilir && !mesgul}
      onDragStart={e => surukle(kart, e)} onDragEnd={birak}>
      <h3 id={`pano-kart-${kart.id}`} tabIndex={-1}>{kart.ad}</h3>
      <div className="pano-rozetler">
        <span className="rozet">
          {kurum?.renk && <span className="nokta" aria-hidden="true"
            ref={el => { if (el) el.style.backgroundColor = kurum.renk ?? ''; }} />}
          {kurum?.ad ?? (gizli && kart.kurumId !== null ? 'Kurum atandı' : satir?.rozetler.kurumEtiketi ?? 'Atanmamış')}
        </span>
        <span className="rozet">{kart.yerel ? 'Yerel' : 'Uzak'}</span>
        {kart.hassas && <span className="rozet sari">Hassas</span>}
        {kart.gitYok && <span className="rozet">Git yok</span>}
        {satir && <>
          <span className="rozet">{gizli ? satir.rozetler.rolEtiketi : satir.rozetler.sahiplik}</span>
          {!gizli && satir.rozetler.katkiEtiketi && <span className="rozet">{satir.rozetler.katkiEtiketi}</span>}
          {satir.rozetler.erisimDogrulanamadi && <span className="rozet sari">Erişim doğrulanamadı</span>}
        </>}
      </div>
      {uzlastirma !== null && !gizli ? <UzlastirmaRozetleri satir={uzlastirma} /> : <>
        {sonCommit !== null && <p className="ipucu">Son commit · {zamanMetni(sonCommit)}</p>}
        {sonCommit === null && Number.isFinite(sonGonderim) && <p className="ipucu">GitHub son gönderim · {zamanMetni(sonGonderim)}</p>}
      </>}
      {kart.canli !== null && <CanliSatiri canli={kart.canli} ad={kart.ad} gizli={gizli} mesgul={mesgul}
        ac={tur => baglantiAc(kart, tur)} />}
      {!gizli && kart.projeId !== null && kart.klasorDurumu !== undefined && <KlasorSatiri projeId={kart.projeId} ad={kart.ad}
        yol={kart.yol} durum={kart.klasorDurumu} yenile={panoYenile} />}
      {!gizli && kart.projeId !== null && kart.klasorDurumu !== undefined && <CoolifyBagiSatiri projeId={kart.projeId}
        ad={kart.ad} panel={kart.coolifyPanel} secenekler={kart.coolifySecenekleri} uygulamaVar={kart.coolifyUygulamaVar}
        uygulamaAd={kart.coolifyUygulamaAd} yenile={panoYenile} />}
      {kart.durum === 'gecici' && Number.isFinite(bitis) && <p className="ipucu">Geçici bitiş · {zamanMetni(bitis)}</p>}
      {kart.tasinabilir && <label className="pano-tasi">
        <span>Taşı</span>
        <select value={kart.durum} aria-label={`${kart.ad} · Durumu değiştir`} disabled={mesgul}
          onChange={e => {
            const p = ProjeDurumuSemasi.safeParse(e.target.value);
            if (p.success) tasi(kart, p.data);
          }}>
          {PROJE_DURUMLARI.map(d => <option key={d} value={d}>{DURUM_ADLARI[d]}</option>)}
        </select>
      </label>}
      {!gizli && kart.projeId !== null && <CalistirKarti projeId={kart.projeId} repo={kart.repo}
        yerel={kart.yerel} yenile={yenile} />}
      {!gizli && kart.projeId !== null && kart.klasorDurumu !== undefined && <>
        <button type="button" className="kucuk ikincil" aria-expanded={defterAcik} aria-controls={`defter-${kart.id}`}
          onClick={() => setDefterAcik(a => !a)}>{defterAcik ? 'Defteri gizle' : 'Defter'}</button>
        {defterAcik && <div id={`defter-${kart.id}`}><ProjeDefteri projeId={kart.projeId} /></div>}
      </>}
    </li>
  );
}

export function Projeler({ aktif, odakIstegi }: { aktif: boolean; odakIstegi?: OdakIstegi | undefined }) {
  const { istemci, kayitModu } = useOfis();
  const rev = useModRev(istemci);
  return aktif ? <Pano key={`${rev}:${kayitModu}`} odakIstegi={odakIstegi} /> : null;
}

function Pano({ odakIstegi }: { odakIstegi: OdakIstegi | undefined }) {
  const { istemci, olaylar, kayitModu, kurum, kurumlar, kurumBildir, secKurum } = useOfis();
  const [degisiklik, setDegisiklik] = useState(0);
  const [envanterDegisikligi, setEnvanterDegisikligi] = useState(0);
  const [gizliKurum, setGizliKurum] = useState(TUMU);
  const [arama, setArama] = useState('');
  const [suruklenen, setSuruklenen] = useState<PanoKarti | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const [senkron, setSenkron] = useState(false);
  // Hariç listesi: arama dışı tercih kalıcı, arama içi tercih arama açılıp kapanınca sıfırlanır.
  const [haricNormal, setHaricNormal] = useState(false);
  const [haricArama, setHaricArama] = useState<boolean | null>(null);
  const [vurgu, setVurgu] = useState<string | null>(null);
  // Öneri bölümü: tercih yoksa 3 ve daha az öneride açık, daha çoğunda kapalı.
  const [oneriTercih, setOneriTercih] = useState<boolean | null>(null);
  const bekleyenOdak = useRef<string | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [bildirim, setBildirim] = useState('');
  const kilit = useRef(false);
  const tasima = useRef<PanoKarti | null>(null);
  const odak = useRef<{ id: string; durum: ProjeDurumu } | null>(null);
  const pano = useVeri(() => istemci.cagir('proje.pano', {}, ProjePanoSonucuSemasi), String(degisiklik));
  const envanter = useVeri(() => istemci.cagir('envanter.liste', { forkDahil: true }, EnvanterListeSonucuSemasi),
    String(envanterDegisikligi));
  // Uzlaştırma rozetleri tamamlayıcıdır: host yanıtı yoksa ya da gizliyse kart eski satırlarıyla görünür, hata gösterilmez.
  const uzlastirma = useVeri(() => istemci.cagir('proje.uzlastirma', {}, ProjeUzlastirmaSonucuSemasi), `uz-${envanterDegisikligi}-${degisiklik}`, !kayitModu);
  const gizli = kayitModu || pano.veri?.gizli === true;
  const uzlastirmaSatirlari = gizli || uzlastirma.veri?.gizli !== false ? [] : uzlastirma.veri.projeler;
  const kurumSecimi = gizli ? gizliKurum : kurum;
  const kartlar = kartlariBirlestir(gizli && !pano.veri?.gizli ? null : pano.veri, envanter.veri?.ogeler ?? [], gizli);
  const kurumSecenekleri = new Map<string, { ad: string; renk: string | null }>(
    gizli ? [] : kurumlar.map(k => [k.id, k]),
  );
  for (const k of pano.veri?.kurumlar ?? []) {
    if (!gizli || pano.veri?.gizli) kurumSecenekleri.set(k.id, { ad: k.ad, renk: k.renk ?? kurumSecenekleri.get(k.id)?.renk ?? null });
  }
  for (const k of kartlar) {
    if (k.kurumId !== null && k.kurumId !== ATANMAMIS && !kurumSecenekleri.has(k.kurumId)) {
      kurumSecenekleri.set(k.kurumId, { ad: k.envanter?.rozetler.kurumEtiketi ?? 'Kurum', renk: null });
    }
  }
  // Arama kurum süzgeciyle birlikte çalışır; sütun sayaçları süzülmüş kartlara göre.
  const kurumdaki = kartlar.filter(k => kurumSecimi === TUMU || (k.kurumId ?? ATANMAMIS) === kurumSecimi);
  const gorunen = aramaSuz(kurumdaki, arama, k => kartAramaAlanlari(
    k, k.kurumId === null ? undefined : kurumSecenekleri.get(k.kurumId)?.ad ?? k.kurumId, gizli));
  const aramaAcik = aramaAktifMi(arama);
  const haric = gorunen.filter(k => k.durum === 'haric');
  // Arama açıkken eşleşme varsa hariç listesi açılır; arama temizlenince arama öncesi hâline döner.
  const haricAcik = aramaAcik ? haricArama ?? haric.length > 0 : haricNormal;
  const haricTercih = aramaAcik ? setHaricArama : setHaricNormal;

  useEffect(() => setHaricArama(null), [aramaAcik]);

  // Dış odak isteği (⌘K paleti): aramayı temizle; kartı bulunca süzgeci/hariç listesini aç, kaydır, vurgula, odakla.
  useEffect(() => {
    if (odakIstegi === undefined || odakIstegi.sayac <= islenenSayac) return;
    islenenSayac = odakIstegi.sayac;
    bekleyenOdak.current = odakIstegi.projeId;
    setArama('');
    setHaricArama(null);
    setVurgu(null);
  }, [odakIstegi]);
  useEffect(() => {
    const hedefId = bekleyenOdak.current;
    // Pano ilk kurulumda `yukleniyor` false başlar; "kart yok" kararı iki liste de sonuçlanınca verilir.
    const bekliyor = (v: { veri: unknown; hata: string | null }) => v.veri === null && v.hata === null;
    if (hedefId === null || pano.yukleniyor || bekliyor(pano) || bekliyor(envanter)) return;
    const kart = kartlar.find(k => k.id === hedefId || k.projeId === hedefId || k.envanter?.id === hedefId);
    if (kart === undefined) { bekleyenOdak.current = null; return; }
    if (aramaAcik) return;
    if (kurumSecimi !== TUMU && (kart.kurumId ?? ATANMAMIS) !== kurumSecimi) { (gizli ? setGizliKurum : secKurum)(TUMU); return; }
    if (kart.durum === 'haric' && !haricAcik) { setHaricNormal(true); return; }
    const oge = document.getElementById(`pano-kart-${kart.id}`);
    if (oge === null) return;
    bekleyenOdak.current = null;
    oge.scrollIntoView?.({ block: 'center' });
    oge.focus();
    setVurgu(kart.id);
    window.setTimeout(() => setVurgu(v => (v === kart.id ? null : v)), 2200);
  });

  useEffect(() => olaylar.dinle(o => {
    if (o.type === 'proje.durum' || o.type === 'proje.ipucu' || o.type === 'crm.saved') setDegisiklik(n => n + 1);
    if (o.type === 'inventory.sync' || o.type === 'inventory.repo') setEnvanterDegisikligi(n => n + 1);
  }), [olaylar]);

  useEffect(() => {
    if (gizli) return;
    for (const k of pano.veri?.kurumlar ?? []) kurumBildir(k.id, k.ad);
  }, [gizli, kurumBildir, pano.veri]);

  useEffect(() => {
    const hedef = odak.current;
    if (!hedef || pano.veri?.projeler.find(p => p.id === hedef.id)?.durum !== hedef.durum) return;
    odak.current = null;
    document.getElementById(`pano-kart-${hedef.id}`)?.focus();
  }, [pano.veri]);

  async function tasi(k: PanoKarti, durum: ProjeDurumu) {
    if (!k.tasinabilir || k.projeId === null || k.durum === durum || kilit.current || gizli) return;
    kilit.current = true;
    setMesgul(true);
    setHata(null);
    setBildirim('');
    const s = await istemci.cagir('proje.durumDegistir',
      { projeId: k.projeId, durum, oncekiDurum: k.durum }, ProjeDurumDegistirSonucuSemasi);
    kilit.current = false;
    setMesgul(false);
    if (!s) return;
    if (!s.ok) setHata(hataMetni(s));
    else {
      odak.current = { id: k.id, durum: s.veri.durum };
      setBildirim(`${k.ad} · ${DURUM_ADLARI[s.veri.durum]}`);
    }
    pano.yenile();
  }

  async function yanitla(p: IpucuYanitlaParams) {
    if (kilit.current || gizli) return;
    kilit.current = true;
    setMesgul(true);
    setHata(null);
    setBildirim('');
    const s = await istemci.cagir('ipucu.yanitla', p, IpucuYanitlaSonucuSemasi);
    kilit.current = false;
    setMesgul(false);
    if (!s) return;
    if (!s.ok) setHata(hataMetni(s));
    else setBildirim(s.veri.yanitlandi ? 'Öneri yanıtlandı.' : 'Öneri artık etkin değil.');
    pano.yenile();
  }

  // Adres renderer'dan geçmez: köprü kimlik + türü host panosundan onaylı https adresine çözer.
  async function baglantiAc(k: PanoKarti, tur: PanoBaglantiTuru) {
    const ac = window.ofis?.projeBaglantiAc;
    if (gizli || k.projeId === null || ac === undefined) return;
    setHata(null);
    setBildirim('');
    const s = await ac(k.projeId, tur);
    if (!s.ok) setHata(hataMetni(s.hata));
    else setBildirim(`${k.ad} · sistem tarayıcısında açıldı`);
  }

  async function senkronla() {
    if (senkron || gizli) return;
    setSenkron(true);
    setHata(null);
    const s = await istemci.cagir('envanter.senkron', { elle: true }, EnvanterSenkronSonucuSemasi);
    setSenkron(false);
    if (s && !s.ok) setHata(hataMetni(s));
    envanter.yenile();
  }

  function surukle(k: PanoKarti, e: DragEvent) {
    if (!k.tasinabilir || mesgul || gizli) { e.preventDefault(); return; }
    tasima.current = k;
    setSuruklenen(k);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(TASIMA_TURU, 'kart');
  }

  function suruklemeBitti() {
    tasima.current = null;
    setSuruklenen(null);
  }

  function suruklemeHedefi(e: DragEvent, durum: ProjeDurumu) {
    if (tasima.current === null || tasima.current.durum === durum) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }

  function birak(e: DragEvent, durum: ProjeDurumu) {
    const k = tasima.current;
    suruklemeBitti();
    if (k === null || e.dataTransfer.getData(TASIMA_TURU) !== 'kart') return;
    e.preventDefault();
    void tasi(k, durum);
  }

  function kartCiz(k: PanoKarti) {
    return <Kart key={k.id} kart={k} vurgu={vurgu === k.id} kurum={k.kurumId === null ? undefined : kurumSecenekleri.get(k.kurumId)}
      gizli={gizli} uzlastirma={uzlastirmaSatiriBul(uzlastirmaSatirlari, k)} mesgul={mesgul} yenile={envanter.yenile} panoYenile={pano.yenile} tasi={(kart, durum) => void tasi(kart, durum)}
      baglantiAc={(kart, tur) => void baglantiAc(kart, tur)} surukle={surukle} birak={suruklemeBitti} />;
  }

  const gorunenKimlikler = new Map(gorunen.map(k => [k.id, k.ad]));
  const ipuclari = pano.veri?.ipuclari.filter(i => gorunenKimlikler.has(i.projeId)) ?? [];
  const kapsam = envanter.veri?.kapsamFarki;
  const oneriAcik = oneriTercih ?? ipuclari.length <= 3;
  return (
    <div className="proje-pano">
      <header className="sekme-basligi">
        <h2>Projeler</h2>
        <label className="pano-kurum-secici">
          Kurum süzgeci
          <select value={kurumSecimi} onChange={e => (gizli ? setGizliKurum : secKurum)(e.target.value)}>
            <option value={TUMU}>Tümü</option>
            {[...kurumSecenekleri].map(([id, k]) => <option key={id} value={id}>{k.ad}</option>)}
            <option value={ATANMAMIS}>Atanmamış</option>
          </select>
        </label>
        <AramaKutusu deger={arama} degisti={setArama} ad="Projelerde ara" sonuc={aramaAcik ? gorunen.length : undefined} />
        {!gizli && <button type="button" disabled={senkron} onClick={() => void senkronla()}>
          {senkron ? 'Senkron sürüyor…' : 'GitHub envanterini yenile'}
        </button>}
      </header>
      <SenkronDurumu kapsam={kapsam} eksikSenkron={envanter.veri?.eksikSenkron === true} gizli={gizli}
        etiket={envanter.veri?.eksikSenkronEtiketi ?? null} sonSenkron={envanter.veri?.sonSenkron ?? null} />
      {(hata ?? pano.hata) && <p role="alert" className="hata">{gizli ? 'Pano yüklenemedi.' : hata ?? pano.hata}</p>}
      {envanter.hata && <p role="alert" className="hata">{gizli ? 'Envanter yüklenemedi.' : envanter.hata}</p>}
      {bildirim && <p role="status" className="basari">{bildirim}</p>}
      {gizli && <p className="ipucu">Kayıt modu açık. Çalıştırma ve loglar gizli.</p>}
      {ipuclari.length > 0 && <section aria-labelledby="pano-ipuclari" className="pano-oneri-bolum">
        <div className="pano-oneri-baslik">
          <h3 id="pano-ipuclari">Yaşam döngüsü önerileri</h3>
          <span className="rozet sari">{ipuclari.length}<span className="t-sr"> öneri</span></span>
          <button type="button" className="kucuk ikincil" aria-expanded={oneriAcik} aria-controls={oneriAcik ? 'pano-oneri-liste' : undefined}
            onClick={() => setOneriTercih(!oneriAcik)}>{oneriAcik ? 'Gizle' : `Önerileri göster (${ipuclari.length})`}</button>
        </div>
        {oneriAcik && <ul id="pano-oneri-liste" className="pano-oneriler">{ipuclari.map(i => <IpucuKarti key={i.id} ipucu={i}
          ad={gorunenKimlikler.get(i.projeId) ?? ''} pasif={gizli || mesgul} yanitla={p => void yanitla(p)} />)}</ul>}
      </section>}
      <div className="pano-sutunlar" aria-label="Proje yaşam durumları" role="region" tabIndex={0}>
        {PROJE_DURUMLARI.map(durum => {
          const sutun = gorunen.filter(k => k.durum === durum);
          return <section key={durum} aria-labelledby={`pano-${durum}`}
            className={`pano-sutun${suruklenen && suruklenen.durum !== durum ? ' birakilabilir' : ''}`}
            onDragEnter={e => suruklemeHedefi(e, durum)} onDragOver={e => suruklemeHedefi(e, durum)}
            onDrop={e => birak(e, durum)}>
            <h3 id={`pano-${durum}`}>{DURUM_ADLARI[durum]} <span className="rozet">{sutun.length}</span></h3>
            <ul>{sutun.map(kartCiz)}</ul>
            {sutun.length === 0 && (pano.yukleniyor ? <Yukleniyor metin="Yükleniyor…" satir={1} />
              : <BosDurum metin={aramaAcik ? 'Eşleşen yok' : 'Proje yok'} />)}
          </section>;
        })}
      </div>
      {haric.length > 0 && <details className="pano-haric" open={haricAcik}
        onToggle={e => { if (e.currentTarget.open !== haricAcik) haricTercih(e.currentTarget.open); }}>
        <summary>Hariç tutulan depolar ({haric.length})</summary>
        <ul>{haric.map(kartCiz)}</ul>
      </details>}
    </div>
  );
}
