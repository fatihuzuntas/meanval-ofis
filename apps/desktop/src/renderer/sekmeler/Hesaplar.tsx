import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  CalisanHesapAtaSonucuSemasi, HesapEkleParamsSemasi, HesapEkleSonucuSemasi, HesapKaldirSonucuSemasi,
  HesapBaglantiSonucuSemasi, HesapEtiketDuzenleSonucuSemasi, HesapKayitListesiSonucuSemasi,
  HesapYoklaSonucuSemasi, SahneYerlesimSonucuSemasi, SimdiDurumSonucuSemasi,
  type HesapBaglantiSonucu, type HesapGorunumu, type HesapKaldirModu, type HesapKaydiGorunumu, type SimdiKotasi,
} from '@ofis/contracts';
import { useModRev, useOfis, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { AramaKutusu } from '../ortak/AramaKutusu.js';
import { aramaAktifMi, aramaSuz } from '../ortak/arama.js';
import { hesapGorunenAdi, hesapTakmaAdlari } from '../ortak/kota.js';
import { SaglayiciLogosu, SAGLAYICI_ADLARI } from '../ortak/SaglayiciLogosu.js';
import { BaglantiDurumu } from './hesaplar/BaglantiDurumu.js';
import { EtiketDuzenleyici } from './hesaplar/EtiketDuzenleyici.js';
import { HesapDurumu } from './hesaplar/HesapDurumu.js';
import { etkinGorunum, saglayiciOzetleri, yoklanacaklar } from './hesaplar/kotaMantik.js';
import { hesaplariGrupla, kayitlarlaBirlestir, saglayiciSayilari, suzgecUygula, type SaglayiciSuzgeci } from './hesaplar/gruplar.js';
import { SaglayiciSecici } from './hesaplar/SaglayiciSecici.js';
import { SimdiGorunumuSemasi } from './SuAn.js';
import { BosDurum, HataSeridi, Yukleniyor } from '../tasarim/Durum.js';
import { useSimdi } from '../tasarim/zaman.js';

const HesapTerminalSonucu = HesapEkleSonucuSemasi.omit({ komutDosyasi: true });
/** Bu oturumda otomatik yoklanan hesaplar; sekme yeniden açılınca tekrar yoklanmaz. */
const OTOMATIK_DENENEN = new Set<string>();
const KALDIRMA = { kayit: 'Kaydı kaldır', cikisVeSil: 'Çıkış yap ve klasörü sil' };

export function Hesaplar({ aktif }: { aktif: boolean }) {
  const { istemci, kayitModu } = useOfis();
  const modRev = useModRev(istemci);
  return aktif ? <HesapIcerigi key={JSON.stringify([modRev, kayitModu])} /> : null;
}

function HesapIcerigi() {
  const { istemci, olaylar, kayitModu } = useOfis();
  const veri = useVeri(() => istemci.cagir('simdi.durum', {}, kayitModu ? SimdiGorunumuSemasi : SimdiDurumSonucuSemasi), 'hesaplar');
  const liste = useVeri(() => istemci.cagir('hesap.liste', {}, HesapKayitListesiSonucuSemasi), 'hesaplar.liste', !kayitModu);
  const kadro = useVeri(() => istemci.cagir('sahne.yerlesim', {}, SahneYerlesimSonucuSemasi), 'hesaplar.kadro', !kayitModu);
  const [yoklanan, setYoklanan] = useState<ReadonlyMap<string, HesapGorunumu>>(new Map());
  const [karar, setKarar] = useState<{ hesapId: string; mod: HesapKaldirModu } | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [bilgi, setBilgi] = useState('');
  const [suzgec, setSuzgec] = useState<SaglayiciSuzgeci>('tumu');
  const [arama, setArama] = useState('');
  const [duzenlenen, setDuzenlenen] = useState<string | null>(null);
  const [testEdilen, setTestEdilen] = useState<ReadonlySet<string>>(new Set());
  const [testSonuclari, setTestSonuclari] = useState<ReadonlyMap<string, HesapBaglantiSonucu>>(new Map());
  const etiketDugmeleri = useRef(new Map<string, HTMLButtonElement>());
  const odakDonus = useRef<string | null>(null);
  const saglayiciAlani = useId();
  const etiketAlani = useId();
  const calisanAlani = useId();
  const hesapAlani = useId();
  const ekleFormu = useId();
  const ataFormu = useId();
  const grupKimligi = useId();
  const yenile = useEffectEvent(() => {
    veri.yenile();
    liste.yenile();
  });

  useEffect(() => olaylar.dinle((o) => {
    if (o.type === 'hesap.durum' || o.type === 'config.degisti') yenile();
  }), [olaylar]);

  // Düzenleyici kapanınca odak "Etiketi düzenle" düğmesine döner.
  useEffect(() => {
    if (duzenlenen !== null || odakDonus.current === null) return;
    etiketDugmeleri.current.get(odakDonus.current)?.focus();
    odakDonus.current = null;
  }, [duzenlenen]);

  // Kayıt modunda liste yüklenmez; kartlar yalnız (opak) kota gözleminden gelir.
  const hesaplar = useMemo(
    () => kayitlarlaBirlestir(veri.veri?.quotas ?? [], kayitModu ? [] : liste.veri?.hesaplar ?? []),
    [veri.veri, liste.veri, kayitModu],
  );
  const yuklendi = veri.veri !== null || (!kayitModu && liste.veri !== null);
  const hesapHaritasi = useMemo(() => hesapTakmaAdlari(hesaplar.map((h) => h.hesapId)), [hesaplar]);
  const kayitlar = useMemo(() => new Map((liste.veri?.hesaplar ?? []).map((k) => [k.hesapId, k] as const)), [liste.veri]);
  const simdi = useSimdi();
  const ozetler = useMemo(
    () => saglayiciOzetleri(hesaplar.map((h) => etkinGorunum(h, yoklanan.get(h.hesapId)).son)),
    [hesaplar, yoklanan],
  );
  const gorunenAd = (h: SimdiKotasi) => (kayitModu
    ? hesapGorunenAdi(h.hesapId, h.hesapEtiketi, true, hesapHaritasi)
    : kayitlar.get(h.hesapId)?.etiket ?? h.hesapEtiketi ?? h.hesapId);
  // Arama sağlayıcı süzgeciyle birlikte çalışır; sayaçlar ve gruplar arama sonucuna göre.
  const aramali = aramaSuz(hesaplar, arama, (h) => [
    gorunenAd(h), h.hesapEtiketi, h.saglayici, SAGLAYICI_ADLARI[h.saglayici], ...(kayitModu ? [] : [h.hesapId]),
  ]);
  const gruplar = hesaplariGrupla(aramali);
  const aramaAcik = aramaAktifMi(arama);
  const girdi = kadro.veri?.girdi;
  const calisanlar = [...new Set([
    ...(girdi?.calisanlar.map((c) => c.id) ?? []),
    ...(girdi?.projeler.filter((p) => !p.uzak).map((p) => p.id) ?? []),
    ...(veri.veri?.employees.map((c) => c.calisanId) ?? []),
  ])].sort((a, b) => a.localeCompare(b, 'tr'));

  // Açılışta eski/yok gözlemli hesaplar bir kez yoklanır; sağlayıcılar paralel, sağlayıcı içi sıralı.
  const otomatikYokla = useEffectEvent(async () => {
    const is = yoklanacaklar(hesaplar.map((h) => ({ hesapId: h.hesapId, saglayici: h.saglayici, observedAt: h.observedAt })), Date.now(), OTOMATIK_DENENEN);
    await Promise.all(Object.values(is).map(async (idler) => {
      for (const hesapId of idler) {
        OTOMATIK_DENENEN.add(hesapId);
        const s = await istemci.cagir('hesap.yokla', { hesapId }, HesapYoklaSonucuSemasi);
        if (s === null || !s.ok) continue;
        setYoklanan((o) => new Map([...o, ...s.veri.hesaplar.map((g) => [g.hesapId, g] as const)]));
      }
    }));
  });
  useEffect(() => {
    if (yuklendi) void otomatikYokla();
  }, [yuklendi, hesaplar.length]);

  function basla() {
    setMesgul(true);
    setHata(null);
    setBilgi('');
  }

  async function yokla(hesapId?: string) {
    basla();
    const s = await istemci.cagir('hesap.yokla', hesapId === undefined ? {} : { hesapId }, HesapYoklaSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) return setHata(hataMetni(s));
    setYoklanan((onceki) => new Map([...onceki, ...s.veri.hesaplar.map((h) => [h.hesapId, h] as const)]));
    setBilgi('Hesap durumu yoklandı.');
    veri.yenile();
  }

  async function ekle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const alanlar = new FormData(form);
    const p = HesapEkleParamsSemasi.safeParse({ saglayici: alanlar.get('saglayici'), etiket: alanlar.get('etiket') });
    if (!p.success) return setHata('Hesap etiketini gir.');
    basla();
    const s = await istemci.cagir('hesap.ekle', p.data, HesapTerminalSonucu);
    setMesgul(false);
    if (s === null) return;
    veri.yenile();
    if (!s.ok) return setHata(hataMetni(s));
    form.reset();
    setBilgi('Terminal açıldı. Girişi sağlayıcının komutuyla tamamla.');
  }

  async function ata(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const alanlar = new FormData(e.currentTarget);
    const calisanId = alanlar.get('calisanId');
    const hesapId = alanlar.get('hesapId');
    if (typeof calisanId !== 'string' || typeof hesapId !== 'string'
      || !calisanlar.includes(calisanId) || !hesaplar.some((h) => h.hesapId === hesapId)) return;
    basla();
    const s = await istemci.cagir('calisan.hesapAta', { calisanId, hesapId }, CalisanHesapAtaSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) return setHata(hataMetni(s));
    setBilgi(`${s.veri.calisanId} için hesap atandı.`);
    veri.yenile();
  }

  async function baglantiTest(hesapId: string) {
    if (testEdilen.has(hesapId)) return;
    setTestEdilen((o) => new Set([...o, hesapId]));
    setHata(null);
    const s = await istemci.cagir('hesap.baglantiTest', { hesapId }, HesapBaglantiSonucuSemasi);
    setTestEdilen((o) => new Set([...o].filter((x) => x !== hesapId)));
    if (s === null) return;
    if (!s.ok) return setHata(hataMetni(s));
    setTestSonuclari((o) => new Map([...o, [hesapId, s.veri]]));
  }

  async function etiketKaydet(hesapId: string, etiket: string) {
    basla();
    const s = await istemci.cagir('hesap.etiketDuzenle', { hesapId, etiket }, HesapEtiketDuzenleSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) return setHata(hataMetni(s));
    odakDonus.current = hesapId;
    setDuzenlenen(null);
    setBilgi(s.veri.etiket === null ? 'Etiket kaldırıldı.' : 'Etiket güncellendi.');
    yenile();
  }

  function etiketKapat(hesapId: string) {
    odakDonus.current = hesapId;
    setDuzenlenen(null);
  }

  function baglantiSonucu(k: HesapKaydiGorunumu | undefined, hesapId: string): HesapBaglantiSonucu | null {
    const yeni = testSonuclari.get(hesapId) ?? null;
    const eski = k?.baglanti ?? null;
    if (yeni === null || eski === null) return yeni ?? eski;
    return yeni.testZamani >= eski.testZamani ? yeni : eski;
  }

  async function kaldir() {
    if (karar === null) return;
    basla();
    const s = await istemci.cagir('hesap.kaldir', karar, HesapKaldirSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    veri.yenile();
    if (!s.ok) return setHata(hataMetni(s));
    setYoklanan((onceki) => {
      const yeni = new Map(onceki);
      yeni.delete(s.veri.hesapId);
      return yeni;
    });
    setKarar(null);
    setBilgi(s.veri.klasorSilindi ? 'Çıkış yapıldı ve hesap klasörü silindi.' : 'Hesap kaydı kaldırıldı.');
  }

  return (
    <div className="sekme-icerigi">
      <div className="sekme-basligi">
        <h2>Hesaplar</h2>
        {!kayitModu && <button type="button" className="ikincil" disabled={mesgul} onClick={() => void yokla()}>Hesapları yokla</button>}
      </div>
      {veri.hata !== null && <HataSeridi metin={veri.hata} yenidenDene={veri.yenile} />}
      <p role="status" className="basari">{bilgi}</p>
      {hata !== null && <HataSeridi metin={hata} kapat={() => setHata(null)} />}
      {!yuklendi && veri.hata === null && <Yukleniyor metin="Hesaplar yükleniyor…" satir={3} />}
      {yuklendi && hesaplar.length === 0 && <BosDurum metin="Kayıtlı hesap yok." ikon="kisi" />}
      {!kayitModu && liste.hata !== null && <p className="ipucu">Etiket ve bağlantı bilgisi okunamadı.</p>}
      {hesaplar.length > 0 && (
        <AramaKutusu deger={arama} degisti={setArama} ad="Hesaplarda ara" sonuc={aramaAcik ? aramali.length : undefined} />
      )}
      {hesaplar.length > 0 && (
        <SaglayiciSecici secili={suzgec} sayilar={saglayiciSayilari(aramali)} ozetler={ozetler} onSec={setSuzgec} />
      )}
      {aramaAcik && hesaplar.length > 0 && aramali.length === 0 && <p className="ipucu">Eşleşen yok</p>}
      {!(aramaAcik && aramali.length === 0) && suzgec !== 'tumu' && hesaplar.length > 0 && !gruplar.some((g) => g.saglayici === suzgec) && (
        <p className="ipucu">Bu sağlayıcıda kayıtlı hesap yok.</p>
      )}
      {suzgecUygula(gruplar, suzgec).map((g) => (
        <section key={g.saglayici} className="hesap-grubu" aria-labelledby={`${grupKimligi}-${g.saglayici}`}>
          <h3 id={`${grupKimligi}-${g.saglayici}`}>
            <SaglayiciLogosu saglayici={g.saglayici} boyut={20} /> {SAGLAYICI_ADLARI[g.saglayici]} <span className="rozet">{g.hesaplar.length}</span>
          </h3>
          <ul className="gorev-listesi">{g.hesaplar.map((h) => {
            const k = kayitlar.get(h.hesapId);
            const ad = gorunenAd(h);
            return (
              <li key={h.hesapId} className="kart hesap-karti">
                <HesapDurumu
                  gozlem={h}
                  yoklama={yoklanan.get(h.hesapId)}
                  simdi={simdi}
                  baslik={ad}
                  kayitModu={kayitModu}
                  baslikAlti={!kayitModu && <div className="hesap-ust">
                    {k?.varsayilan === true && <span className="rozet">Varsayılan</span>}
                    {k?.yonetilen === true && <span className="rozet">Ek hesap</span>}
                    <BaglantiDurumu
                      sonuc={baglantiSonucu(k, h.hesapId)}
                      testEdiliyor={testEdilen.has(h.hesapId)}
                      saglayici={h.saglayici}
                      varsayilan={k?.varsayilan === true}
                    />
                    {k?.etiket != null && <small className="ipucu">{h.hesapId}</small>}
                  </div>}
                />
                {!kayitModu && <div className="satir-dugmeler hesap-eylem">
                  <button type="button" className="ikincil kucuk" disabled={testEdilen.has(h.hesapId)} onClick={() => void baglantiTest(h.hesapId)}>Bağlantıyı test et</button>
                  <button
                    type="button" className="ikincil kucuk" disabled={mesgul}
                    ref={(d) => { if (d === null) etiketDugmeleri.current.delete(h.hesapId); else etiketDugmeleri.current.set(h.hesapId, d); }}
                    onClick={() => setDuzenlenen(h.hesapId)}
                  >Etiketi düzenle</button>
                  <button type="button" className="ikincil kucuk" disabled={mesgul} onClick={() => void yokla(h.hesapId)}>Yokla</button>
                  {h.saglayici !== 'agy' && k?.yonetilen !== false && <>
                    <button type="button" className="ikincil kucuk" disabled={mesgul} onClick={() => setKarar({ hesapId: h.hesapId, mod: 'kayit' })}>{KALDIRMA.kayit}</button>
                    <button type="button" className="ikincil kucuk" disabled={mesgul} onClick={() => setKarar({ hesapId: h.hesapId, mod: 'cikisVeSil' })}>{KALDIRMA.cikisVeSil}</button>
                  </>}
                </div>}
                {!kayitModu && duzenlenen === h.hesapId && (
                  <EtiketDuzenleyici
                    gorunenAd={ad} etiket={k?.etiket ?? h.hesapEtiketi} mesgul={mesgul}
                    onKaydet={(e) => void etiketKaydet(h.hesapId, e)} onVazgec={() => etiketKapat(h.hesapId)}
                  />
                )}
                {!kayitModu && karar?.hesapId === h.hesapId && (
                  <div className="uyari-kutusu">
                    <p>{ad} · {KALDIRMA[karar.mod]}?</p>
                    <div className="satir-dugmeler">
                      <button type="button" disabled={mesgul} onClick={() => void kaldir()}>Onayla</button>
                      <button type="button" className="ikincil" disabled={mesgul} onClick={() => setKarar(null)}>Vazgeç</button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}</ul>
        </section>
      ))}
      {!kayitModu && <>
        <form className="kart" aria-labelledby={ekleFormu} onSubmit={(e) => void ekle(e)}>
          <h3 id={ekleFormu}>Hesap ekle</h3>
          <div className="satir-dugmeler">
            <label htmlFor={saglayiciAlani}>Sağlayıcı</label>
            <select id={saglayiciAlani} name="saglayici"><option value="claude">Claude</option><option value="codex">Codex</option></select>
            <label htmlFor={etiketAlani}>Hesap etiketi (zorunlu)</label>
            <input id={etiketAlani} name="etiket" required maxLength={80} />
            <button type="submit" disabled={mesgul}>Terminal’de giriş yap</button>
          </div>
        </form>
        <form className="kart" aria-labelledby={ataFormu} onSubmit={(e) => void ata(e)}>
          <h3 id={ataFormu}>Çalışana hesap ata</h3>
          <p className="ipucu">Atama sonraki görevler için geçerlidir. Limitteki işler kendi hesabında bekler.</p>
          {kadro.hata !== null && <p role="alert" className="hata">{kadro.hata}</p>}
          <div className="satir-dugmeler">
            <label htmlFor={calisanAlani}>Çalışan (zorunlu)</label>
            <select id={calisanAlani} name="calisanId" required defaultValue="">
              <option value="">Çalışan seç</option>
              {calisanlar.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
            <label htmlFor={hesapAlani}>Hesap (zorunlu)</label>
            <select id={hesapAlani} name="hesapId" required defaultValue="">
              <option value="">Hesap seç</option>
              {gruplar.map((g) => (
                <optgroup key={g.saglayici} label={SAGLAYICI_ADLARI[g.saglayici]}>
                  {g.hesaplar.map((h) => <option key={h.hesapId} value={h.hesapId}>{gorunenAd(h)} · {h.saglayici}</option>)}
                </optgroup>
              ))}
            </select>
            <button type="submit" disabled={mesgul || calisanlar.length === 0 || hesaplar.length === 0}>Hesabı ata</button>
          </div>
        </form>
      </>}
    </div>
  );
}
