// Görevler'deki "Görev ver" formu (GmPlanKarti.tsx'ten ayrıldı): Kime (GM, çalışan, proje sorumlusu), Yetenek, Proje.
// GM ya da Claude çalışanına yeteneksiz iş gömülü terminalde (terminal.secim → terminal.isVer; yeni proje onay kartı);
// Codex/agy, finans çalışanı ve yetenekli iş SDK'da (gm.planla / gorev.olustur). Bellek kritikse terminal açılışı onayla.
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  CalisanListeSonucuSemasi, ProjeYeniOnerSonucuSemasi, TerminalIsVerSonucuSemasi, TerminalSecimSonucuSemasi,
  GmPlanlaParamsSemasi, GmSonucuSemasi, GorevOlusturParamsSemasi, GorevOlusturSonucuSemasi,
  ProjePanoSonucuSemasi, SahneYerlesimSonucuSemasi, SimdiDurumSonucuSemasi, YetenekListeSonucuSemasi,
  type ProjeYeniOnerSonucu, type TerminalIsVerSonucu, type TerminalSecimSonucu,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { TUMU } from '../ortak/kurumlar.js';
import { YineDeCalistirKutusu, yineGerekliMi, type YineBekleyen } from '../ortak/YineDeCalistir.js';
import { arkaPlanAciklamasi, GM_ETIKETI, yetenekSecenekleri } from './composer/kime.js';
import type { GmGorevi } from './GmPlanKarti.js';
import { hucreKanitliHazirMi } from './yetenek/yetenekGosterim.js';
import { baslikUret, hedefAdi, type TerminalSekmesi } from './terminal/TerminalPaneli.js';
import { YeniProjeAkisi } from './terminal/YeniProjeOnayKarti.js';
import { kaynakOnayiParam, useBellekOnayi } from './terminal/bellekOnayi.js';
import { bellekKapiliKarar, kararCoz, kisiselKonuSlug, useOnayBirakici } from './terminal/yeniProjeKarar.js';

const GM_NEDENI = {
  hesap_yok: 'Genel müdür hesabı yok.', limitli: 'Genel müdür hesabı limitli.',
  ofis_dur: 'Ofis durdurma eşiği aşıldı.', gunluk_tavan: 'Günlük kullanım tavanı aşıldı.',
  saglayici_yok: 'Genel müdür sağlayıcısı kurulu değil.',
};
export function GorevKime({ onPlan, onTerminal }: { onPlan: (plan: GmGorevi) => void; onTerminal?: ((s: TerminalSekmesi) => void) | undefined }) {
  const { istemci, kurum, kayitModu } = useOfis();
  if (kayitModu) return <p className="ipucu">Kayıt modunda iş verilemez (genel müdür ve çalışanlar dahil); kayıt modu kapanınca kullanılabilir.</p>;
  return <KimeFormu key={kurum} istemci={istemci} kurum={kurum} onPlan={onPlan} onTerminal={onTerminal} />;
}

function KimeFormu({ kurum, istemci, onPlan, onTerminal }: {
  kurum: string;
  istemci: ReturnType<typeof useOfis>['istemci'];
  onPlan: (plan: GmGorevi) => void;
  onTerminal?: ((s: TerminalSekmesi) => void) | undefined;
}) {
  const [kime, setKime] = useState('');
  const [yetenek, setYetenek] = useState('');
  const [projeId, setProje] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const [bilgi, setBilgi] = useState('');
  const [hata, setHata] = useState<string | null>(null);
  const [yine, setYine] = useState<YineBekleyen | null>(null);
  const [yeniProje, setYeniProje] = useState<{ secim: TerminalSecimSonucu; soru: string; onizleme: ProjeYeniOnerSonucu | null } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const { kayitModu } = useOfis();
  const { ref: bekleyen, birak } = useOnayBirakici(istemci);
  const bellek = useBellekOnayi();
  const baslik = useId();
  const kimeAlani = useId();
  const yetenekAlani = useId();
  const projeAlani = useId();
  const gorevAlani = useId();

  const kadro = useVeri(() => istemci.cagir('sahne.yerlesim', {}, SahneYerlesimSonucuSemasi), 'gorev.kadro');
  const pano = useVeri(() => istemci.cagir('proje.pano', {}, ProjePanoSonucuSemasi), 'gorev.projeler');
  const yetenekler = useVeri(() => istemci.cagir('yetenek.liste', {}, YetenekListeSonucuSemasi), 'gorev.yetenek');
  const simdi = useVeri(() => istemci.cagir('simdi.durum', {}, SimdiDurumSonucuSemasi), 'gorev.uyum', yetenek !== '');
  const calisanlar = useVeri(() => istemci.cagir('calisan.liste', {}, CalisanListeSonucuSemasi), 'gorev.calisanlar');
  const girdi = kadro.veri?.girdi;
  const roller = (girdi?.calisanlar ?? []).filter((c) => c.tur !== 'yonetim');
  const projeler = (girdi?.projeler ?? []).filter((p) => p.durum !== 'haric' && (kurum === TUMU || p.kurum === kurum));
  const adlar = new Map(pano.veri?.projeler.map((p) => [p.id, p.ad]));
  const sorumlular = projeler.filter((p) => !roller.some((r) => r.id === p.id));
  const satirlar = [...(yetenekler.veri?.satirlar ?? []), ...(yetenekler.veri?.mcp ?? [])];
  const secenekler = yetenekSecenekleri(satirlar);
  const yetenekSatiri = satirlar.find((s) => s.id === yetenek);
  const hedefProje = sorumlular.find((p) => p.id === kime);
  const calisanSecenekleri = [
    ...roller.map((r) => ({ id: r.id, ad: r.id, uzak: false })),
    ...sorumlular.map((p) => ({ id: p.id, ad: adlar.get(p.id) ?? p.id, uzak: p.uzak === true })),
  ].map((c) => {
    const aktif = simdi.veri?.employees.findLast((a) => a.calisanId === c.id && !a.stale && a.saglayici !== 'demo');
    const hucre = yetenekSatiri?.hucreler.find((h) => h.saglayici === aktif?.saglayici);
    if (c.uzak) return { ...c, sira: 2, gerekce: 'Önce projeyi klonla' };
    if (yetenekSatiri === undefined) return { ...c, sira: 0, gerekce: null };
    if (aktif === undefined) return { ...c, sira: 1, gerekce: 'Uygunluk host’ta doğrulanır' };
    if (hucre !== undefined && hucreKanitliHazirMi(hucre)) return { ...c, sira: 0, gerekce: null };
    return { ...c, sira: 2, gerekce: hucre?.gerekce ?? 'Bu sağlayıcıda yetenek yok' };
  }).sort((a, b) => a.sira - b.sira);

  // Telefonla aynı kural: GM ya da Claude çalışanı (finans değil) ve yetenek yok → terminal; Codex/agy, finans çalışanı ve
  // yetenekli iş SDK'da kalır. Sağlayıcısı bilinmeyen çalışana iş verilmez (SDK'ya sessizce düşmez); terminal uygunken
  // SDK yalnız bilinçli "Arka planda" tıklamasıyla.
  const kimeCalisan = calisanlar.veri?.calisanlar.find((c) => c.id === kime);
  const kimeBilinmiyor = onTerminal !== undefined && yetenek === '' && kime !== '' && kimeCalisan === undefined;
  const terminalUygun = onTerminal !== undefined && yetenek === ''
    && (kime === '' || (kimeCalisan !== undefined && kimeCalisan.saglayici === 'claude' && kimeCalisan.mcpProfili !== 'finans'));

  function terminalTamam(veri: TerminalIsVerSonucu, hesapId: string, soru: string) {
    if (onTerminal === undefined) return;
    const baslik = baslikUret(soru);
    onTerminal({
      termId: veri.termId, sessionId: veri.sessionId, hedef: veri.hedef, hesapId,
      baslik: baslik === '' ? hedefAdi(veri.hedef) : baslik, soru, uzaktan: veri.uzaktan === true,
    });
    setBilgi(veri.yeni ? 'Terminal açıldı.' : 'İş açık terminale yazıldı.');
    yeniProjeKapat();
    formRef.current?.reset();
  }
  function yeniProjeKapat() { birak(); setYeniProje(null); }
  // Composer ile aynı: Kime, Yetenek, Proje ya da metin değişince açık yeni proje kartı kapanır, bekleyen onay reddedilir.
  function secimDegisti() { if (yeniProje !== null) yeniProjeKapat(); }

  async function yeniProjeOnerAc() {
    if (mesgul || yeniProje === null || yeniProje.secim.hedef.tur !== 'yeni_proje') return;
    const h = yeniProje.secim.hedef;
    birak();
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('proje.yeniOner', {
      id: h.id, ad: h.ad, ...(h.kurum === undefined ? {} : { kurum: h.kurum }), soru: yeniProje.soru, hesapId: yeniProje.secim.hesapId,
    }, ProjeYeniOnerSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) return setHata(hataMetni(s));
    bekleyen.current = s.veri.onayId;
    setYeniProje({ ...yeniProje, onizleme: s.veri });
  }

  async function yeniProjeKararVer(karar: 'onayla' | 'reddet', kisiselKonuAc = false) {
    if (mesgul || yeniProje?.onizleme === null || yeniProje === null) return;
    setMesgul(true);
    setHata(null);
    const o = yeniProje.onizleme;
    const params = karar === 'onayla'
      ? { onayId: o.onayId, karar, hash: o.hash }
      : { onayId: o.onayId, karar, ...(kisiselKonuAc ? { kisiselKonuAc: true as const } : {}) };
    bekleyen.current = null;
    const s = await bellekKapiliKarar(istemci, bellek, params, {
      soru: yeniProje.soru, hesapId: yeniProje.secim.hesapId, kisiselKonu: kisiselKonuSlug(o.id),
    });
    setMesgul(false);
    if (s === null || !s.ok) {
      if (s?.ok === false && (s.kod === 'onay_kapali' || s.kod === 'onizleme_bayat')) setYeniProje(null);
      else bekleyen.current = o.onayId;
      return s?.ok === false ? setHata(hataMetni(s)) : undefined;
    }
    const c = kararCoz(s.veri, o.ad);
    if (c.tur === 'terminal') return terminalTamam(c.terminal, yeniProje.secim.hesapId, yeniProje.soru);
    setYeniProje(null);
    if (c.tur === 'terminalsiz') {
      // Proje kayıtlı: Proje kutusu yeni projeye döner, yeniden gönderince orada açılır.
      kadro.yenile(); pano.yenile();
      setProje(c.projeId); setHata(c.uyari);
    } else if (c.uyari !== undefined) setHata(c.uyari);
  }

  async function yeniProjeKisiselAc() {
    if (mesgul || yeniProje === null || yeniProje.secim.hedef.tur !== 'yeni_proje') return;
    setMesgul(true);
    setHata(null);
    const { soru } = yeniProje;
    const konu = kisiselKonuSlug(yeniProje.secim.hedef.id);
    const hesapId = yeniProje.secim.hesapId;
    const s = await bellek.kapili((onay) => istemci.cagir('terminal.isVer', {
      soru, kisiselKonu: konu, hesapId, ...kaynakOnayiParam(onay),
    }, TerminalIsVerSonucuSemasi));
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) return setHata(hataMetni(s));
    terminalTamam(s.veri, yeniProje.secim.hesapId, yeniProje.soru);
  }

  async function terminaldeVer(form: HTMLFormElement) {
    const soru = String(new FormData(form).get('prompt') ?? '').trim();
    if (mesgul || onTerminal === undefined || soru === '') return setHata('Görev metnini ve seçimi kontrol et.');
    const hedefProjeId = hedefProje !== undefined ? hedefProje.id : projeId === '' ? undefined : projeId;
    setMesgul(true);
    setBilgi('');
    setHata(null);
    yeniProjeKapat();
    const sec = await istemci.cagir('terminal.secim', {
      soru, ...(hedefProjeId === undefined ? {} : { projeId: hedefProjeId }),
      ...(kimeCalisan === undefined ? {} : { hesapId: kimeCalisan.hesapId }),
    }, TerminalSecimSonucuSemasi);
    if (sec === null || !sec.ok) {
      setMesgul(false);
      if (sec !== null) setHata(hataMetni(sec));
      return;
    }
    const h = sec.veri.hedef;
    if (h.tur === 'yeni_proje') {
      setMesgul(false);
      setYeniProje({ secim: sec.veri, soru, onizleme: null });
      return;
    }
    const hedefParam = h.tur === 'proje' ? { projeId: h.projeId } : { kisiselKonu: h.konu };
    const s = await bellek.kapili((onay) => istemci.cagir('terminal.isVer', {
      soru, ...hedefParam, hesapId: sec.veri.hesapId, ...kaynakOnayiParam(onay),
    }, TerminalIsVerSonucuSemasi));
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) return setHata(hataMetni(s));
    terminalTamam(s.veri, sec.veri.hesapId, soru);
  }

  async function gonder(form: HTMLFormElement, yineDeCalistir: boolean) {
    if (mesgul) return;
    const prompt = new FormData(form).get('prompt');
    const p = {
      prompt,
      ...(projeId === '' ? {} : { projeId }),
      ...(yetenek === '' ? {} : { yetenek }),
      ...(yineDeCalistir ? { yineDeCalistir } : {}),
    };
    const gm = GmPlanlaParamsSemasi.safeParse(p);
    const dogrudan = GorevOlusturParamsSemasi.safeParse({ ...p, calisanId: kime });
    const calisan = calisanSecenekleri.find((c) => c.id === kime);
    if (!gm.success || (kime !== '' && (!dogrudan.success || calisan === undefined))) return setHata('Görev metnini ve seçimi kontrol et.');
    if (calisan?.sira === 2) return setHata(calisan.gerekce);
    if (yetenek !== '' && secenekler.find((s) => s.id === yetenek)?.pasif !== false) return setHata('Yetenek için hazır yoklama kaydı yok.');
    setMesgul(true);
    setBilgi('');
    setHata(null);
    const s = kime !== '' && dogrudan.success
      ? await istemci.cagir('gorev.olustur', dogrudan.data, GorevOlusturSonucuSemasi)
      : await istemci.cagir('gm.planla', gm.data, GmSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      if ((kime !== '' || yetenek !== '') && yineGerekliMi(s.kod)) setYine({ kod: s.kod, mesaj: s.mesaj });
      else setHata(hataMetni(s));
      return;
    }
    const sonuc = s.veri;
    if ('tur' in sonuc) {
      if (sonuc.tur === 'gm_kapali') {
        const mesaj = GM_NEDENI[sonuc.neden];
        if (yetenek !== '' && yineGerekliMi(sonuc.neden)) setYine({ kod: sonuc.neden, mesaj });
        else setHata(`${mesaj} Bir çalışan veya hazır yetenek seç.`);
        return;
      }
      if (sonuc.tur === 'kullanici') return setHata(sonuc.hatalar.join(' ') || 'Plan oluşturulamadı.');
      if (sonuc.tur === 'desteklenmiyor') return setHata([sonuc.gerekce, sonuc.elleDevam].filter(Boolean).join(' '));
      if (sonuc.durum === 'plan_bekliyor') onPlan(sonuc);
      setBilgi(sonuc.durum === 'plan_bekliyor' ? 'Plan onay bekliyor.' : 'Görev oluşturuldu.');
    } else {
      setBilgi('Görev oluşturuldu.');
    }
    setYine(null);
    yeniProjeKapat();
    form.reset();
  }

  function formGonder(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (kimeBilinmiyor) return setHata('Çalışanın sağlayıcısı bilinmiyor; liste yüklenince yeniden dene.');
    void (terminalUygun ? terminaldeVer(e.currentTarget) : gonder(e.currentTarget, false));
  }

  return <form ref={formRef} className="kart" aria-labelledby={baslik} onSubmit={formGonder}>
    <h3 id={baslik}>Görev ver</h3>
    <div className="satir-dugmeler">
      <label htmlFor={kimeAlani}>Kime</label>
      <select id={kimeAlani} name="calisanId" value={kime} disabled={mesgul} onChange={(e) => {
        setKime(e.target.value); setProje(''); setYine(null); secimDegisti();
      }}>
        <option value="">{GM_ETIKETI}</option>
        {calisanSecenekleri.map((c) => <option key={c.id} value={c.id} disabled={c.sira === 2}>
          {c.ad}{c.gerekce !== null && ` · ${c.gerekce}`}
        </option>)}
      </select>
      <label htmlFor={yetenekAlani}>Yetenek</label>
      <select id={yetenekAlani} name="yetenek" value={yetenek} disabled={mesgul} onChange={(e) => { setYetenek(e.target.value); setYine(null); secimDegisti(); }}>
        <option value="">Belirtme</option>
        {secenekler.map((s) => <option key={s.id} value={s.id} disabled={s.pasif}>{s.ad}{s.pasif && ` · ${s.gerekce}`}</option>)}
      </select>
      {hedefProje === undefined && <>
        <label htmlFor={projeAlani}>Proje</label>
        <select id={projeAlani} name="projeId" value={projeId} disabled={mesgul} onChange={(e) => { setProje(e.target.value); setYine(null); secimDegisti(); }}>
          <option value="">Belirtme</option>
          {projeler.map((p) => <option key={p.id} value={p.id} disabled={p.uzak}>{adlar.get(p.id) ?? p.id}</option>)}
        </select>
      </>}
    </div>
    <div className="satir-dugmeler">
      <label htmlFor={gorevAlani}>Görev metni (zorunlu)</label>
      <textarea id={gorevAlani} name="prompt" rows={3} required maxLength={20_000} disabled={mesgul} onChange={() => { setYine(null); secimDegisti(); }} />
      <button type="submit" disabled={mesgul}>{terminalUygun || kimeBilinmiyor ? 'Terminalde ver' : 'Görevi ver'}</button>
      {terminalUygun && <button type="button" className="ikincil" disabled={mesgul} title={arkaPlanAciklamasi(kime === '')}
        onClick={() => { if (formRef.current !== null) void gonder(formRef.current, false); }}>Arka planda</button>}
    </div>
    {kadro.hata !== null && <p role="alert" className="hata">Çalışan listesi alınamadı. {kadro.hata}</p>}
    {yetenekler.hata !== null && <p role="alert" className="hata">Yetenek listesi alınamadı. {yetenekler.hata}</p>}
    {yeniProje !== null && yeniProje.secim.hedef.tur === 'yeni_proje' && (
      <YeniProjeAkisi hedef={yeniProje.secim.hedef} onizleme={yeniProje.onizleme} mesgul={mesgul} kayitModu={kayitModu}
        onOner={() => void yeniProjeOnerAc()} onOnayla={() => void yeniProjeKararVer('onayla')} onReddet={() => void yeniProjeKararVer('reddet')}
        onKisiselAc={() => void (yeniProje.onizleme === null ? yeniProjeKisiselAc() : yeniProjeKararVer('reddet', true))} />
    )}
    {bellek.kutu}
    {yine !== null && <YineDeCalistirKutusu bekleyen={yine} mesgul={mesgul} onOnay={() => {
      if (formRef.current !== null) void gonder(formRef.current, true);
    }} onVazgec={() => setYine(null)} />}
    <p role="status" className="basari">{bilgi}</p>
    {hata !== null && <p role="alert" className="hata">{hata}</p>}
  </form>;
}
