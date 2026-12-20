// Composer (alt orta): çok satırlı kutu, "Kime", proje; elle iş gömülü terminalde, bilinçli SDK kaçışı "Arka planda" (Ctrl/Cmd+Enter).
// Çalışan seçenekleri onaylı kadrodan (`calisan.liste`, yoksa `sahne.yerlesim`) okunur; `simdi.durum` (`ps`/`lsof`)
// tetiklenmez. Canlı koşu durumu olay akışından ayrı rozet olarak gösterilir (d7 Composer.tsx:57).
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import {
  CalisanListeSonucuSemasi, type Effort, GmSonucuSemasi, GorevOlusturSonucuSemasi, ProjePanoSonucuSemasi,
  SahneYerlesimSonucuSemasi, type GmSonucu,
} from '@ofis/contracts';
import { useOfis, useOlaySurumu, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { YineDeCalistirKutusu, yineGerekliMi, type YineBekleyen } from '../ortak/YineDeCalistir.js';
import {
  arkaPlanAciklamasi, calisanModelleri, EFFORT_SECENEKLERI, effortDesteklenir, GM_ETIKETI, gonderimIstegi, kimeAyristir, kimeDegeri,
  modelGecerliMi, yetenekSecenekleri, type KimeSecimi,
} from './composer/kime.js';
import { PROJE_YENILEYEN_OLAYLAR, useKadroTetigi, useOlayTetigi } from './composer/kadroTazele.js';
import { EkCipleri, EkDugmesi, useEkler } from './composer/EkAlani.js';
import { calisanRozeti, gorevKayitlari } from './gorev/gorevDurumu.js';
import { yetenekListesiIste } from './yetenek/yetenekListesi.js';
import { SecimCipi, useTerminalSecimi } from './terminal/SecimCipi.js';
import type { TerminalSekmesi } from './terminal/TerminalPaneli.js';
import './composer/composer.css';
import './terminal/terminal.css';

const YETENEK_YENILEYEN_OLAYLAR: ReadonlySet<string> = new Set(['capability.changed']);
const YETENEK_DILIMI_MS = 6 * 60 * 60 * 1000;

const KAPALI_NEDENLER: Readonly<Record<string, string>> = {
  hesap_yok: 'Genel müdür hesabı yok.', limitli: 'Genel müdür hesabı limitli.', ofis_dur: 'Claude kullanımı ofis durdurma eşiğinin üstünde.',
  gunluk_tavan: 'Ofis günlük Claude tavanı aşıldı.', saglayici_yok: 'Genel müdür sağlayıcısı kurulu değil.',
};

/** Dış Kime isteği: "Kim ne yapabilir" yeteneği ya da ⌘K paletinden çalışan; n her istekte artar. */
export type KimeIstegi = { yetenekId: string; n: number } | { calisanId: string; n: number };

function gmSonucMetni(s: GmSonucu): string {
  switch (s.tur) {
    case 'gorev': return s.durum === 'plan_bekliyor' ? 'Plan hazır; Görevler sekmesinde onayını bekliyor.' : 'Görev verildi.';
    case 'kullanici': return `Plan uygulanamadı: ${s.hatalar.join(' ')}`;
    case 'gm_kapali': return `Genel müdür kapalı: ${KAPALI_NEDENLER[s.neden] ?? s.neden}`;
    case 'desteklenmiyor': return `Desteklenmiyor: ${s.gerekce}${s.elleDevam !== null ? ` ${s.elleDevam}` : ''}`;
  }
}

/**
 * `onTerminal` verilince elle iş (genel müdür ya da Claude çalışanı) Enter/"Terminalde aç" ile terminalde başlar; SDK
 * yalnız bilinçli kaçışla (Ctrl/Cmd+Enter, "Planla (arka planda)"/"Arka planda"), sessiz düşüş yok. Yetenek, Codex/agy
 * ve finans çalışanı "Görevi ver" ile SDK'da kalır.
 */
export function Composer({ istek, onTerminal }: { istek: KimeIstegi | null; onTerminal?: ((s: TerminalSekmesi) => void) | undefined }) {
  const { istemci, olaylar, kayitModu } = useOfis();
  const surum = useOlaySurumu(olaylar);
  const [secim, setSecim] = useState<KimeSecimi>({ tur: 'gm' });
  const [prompt, setPrompt] = useState('');
  const [projeId, setProjeId] = useState('');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState<Effort | ''>('');
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [bilgi, setBilgi] = useState<string | null>(null);
  const [yine, setYine] = useState<YineBekleyen | null>(null);
  const ek = useEkler(istemci, kayitModu);
  const trm = useTerminalSecimi(istemci, kayitModu);

  // `tazele`: görev kapısı aynı kayda bakar; 24 saati geçmiş yoklama burada da (sıfır token) yenilenir,
  // yoksa Kim Ne Yapabilir açılmadıkça belge kanıtı 48 saatte düşüp yetenekli görevi kapatır. Arkada biten
  // yoklama (`capability.changed`) ve açık kalan pencerede altı saatlik dilim listeyi yeniden çeker.
  const yetenekTetigi = useOlayTetigi(olaylar, YETENEK_YENILEYEN_OLAYLAR);
  const yetenekDilimi = Math.floor(Date.now() / YETENEK_DILIMI_MS);
  const yetenekler = useVeri(() => yetenekListesiIste(istemci), `composer.yetenek:${yetenekTetigi}:${yetenekDilimi}`);
  // Proje listesi onay, yapılandırma değişimi ve İş Kabul tesliminde tazelenir (canlı 5 bulgu 2).
  const projeTetigi = useOlayTetigi(olaylar, PROJE_YENILEYEN_OLAYLAR);
  const pano = useVeri(() => istemci.cagir('proje.pano', {}, ProjePanoSonucuSemasi), `composer.pano:${projeTetigi}`, !kayitModu);
  // Yapılandırma onayı/değişimi sonrası Kime listesi sayfa yenilenmeden tazelenir (canlı 4 bulgu 2).
  const kadroTetigi = useKadroTetigi(olaylar);
  const kadro = useVeri(() => istemci.cagir('calisan.liste', {}, CalisanListeSonucuSemasi), `composer.calisan:${kadroTetigi}`, !kayitModu);
  const sahne = useVeri(
    () => istemci.cagir('sahne.yerlesim', {}, SahneYerlesimSonucuSemasi),
    `composer.sahne:${kadroTetigi}`,
    !kayitModu && kadro.hata !== null,
  );

  // "Kim ne yapabilir" ekranındaki "Görev ver" ya da paletteki çalışan Kime'yi doldurur.
  useEffect(() => {
    if (istek !== null) {
      setSecim('calisanId' in istek ? { tur: 'calisan', id: istek.calisanId } : { tur: 'yetenek', id: istek.yetenekId });
      setYine(null);
      trm.sifirla();
    }
  }, [istek, trm.sifirla]);

  const secenekler = yetenekler.veri === null ? [] : yetenekSecenekleri([...yetenekler.veri.satirlar, ...yetenekler.veri.mcp]);
  const calisanlar = useMemo(() => {
    if (kayitModu) return [] as { id: string; etiket: string }[];
    if (kadro.veri !== null) {
      return kadro.veri.calisanlar
        .filter((c) => c.tur !== 'yonetim')
        .map((c) => ({ id: c.id, etiket: c.takmaAd === c.id ? c.id : `${c.id} · ${c.takmaAd}` }));
    }
    const g = sahne.veri?.girdi;
    if (g === undefined) return [];
    const roller = g.calisanlar.filter((c) => c.tur !== 'yonetim').map((c) => ({ id: c.id, etiket: c.id }));
    const rolSet = new Set(roller.map((r) => r.id));
    const sorumlular = g.projeler
      .filter((p) => p.durum !== 'haric' && !p.uzak && !rolSet.has(p.id))
      .map((p) => ({ id: p.id, etiket: p.id }));
    return [...roller, ...sorumlular];
  }, [kayitModu, kadro.veri, sahne.veri]);
  // Rozet Görevler kartıyla aynı kaynaktan: limitteki/kuyruktaki çalışan "Çalışıyor" görünmez (canlı 5 bulgu 6).
  const gorevler = useMemo(() => gorevKayitlari(olaylar.olaylar, olaylar.uzlastirma), [olaylar, surum]);
  const rozet = secim.tur === 'calisan' ? calisanRozeti(gorevler, secim.id) : null;
  const projeler = kayitModu || pano.veri?.gizli === true ? [] : (pano.veri?.projeler ?? []);
  const seciliPasif = secim.tur === 'yetenek' && secenekler.find((x) => x.id === secim.id)?.pasif !== false;
  const modelGecerli = secim.tur !== 'calisan' || modelGecerliMi(model.trim());
  // Hesabın son yoklamada saklanan modelleri; Composer yoklama tetiklemez (yalnız `calisan.liste` okunur).
  const modeller = secim.tur === 'calisan' ? calisanModelleri(kadro.veri, secim.id) : null;
  // Model, çalışan ya da liste değişip seçili düzey desteklenmez olursa varsayılana döner (pasif seçenek gönderilmez).
  if (!effortDesteklenir(modeller, model.trim(), effort)) setEffort('');
  const gonderilebilir = prompt.trim() !== '' && modelGecerli && !seciliPasif && !mesgul && ek.gonderilebilir;
  // Telefonla aynı kural: Kime = genel müdür ya da Claude çalışanı (finans değil) terminalde başlar; Codex/agy, finans
  // profilli çalışan ve yetenek SDK'da kalır. Sağlayıcısı bilinmeyen çalışan ya da kayıt modu iş vermez (SDK'ya düşmez).
  // Elle proje/hesap çipten seçilir. Ek (görsel) terminale `ekler` ile gider.
  const seciliCalisan = secim.tur === 'calisan' ? kadro.veri?.calisanlar.find((c) => c.id === secim.id) : undefined;
  const calisanBilinmiyor = secim.tur === 'calisan' && seciliCalisan === undefined;
  const terminalIsi = onTerminal !== undefined
    && (secim.tur === 'gm' || calisanBilinmiyor || (seciliCalisan?.saglayici === 'claude' && seciliCalisan.mcpProfili !== 'finans'));
  const terminalAcik = terminalIsi && !kayitModu && !calisanBilinmiyor;
  const terminalEngeli = !terminalIsi || terminalAcik ? null
    : kayitModu ? 'Kayıt modunda terminal kapalı; elle iş kayıt modu kapanınca verilebilir.'
      : 'Çalışanın sağlayıcısı bilinmiyor; liste yüklenince iş verilebilir.';
  const terminalAcilabilir = terminalAcik && prompt.trim() !== '' && !trm.mesgul && ek.gonderilebilir;

  function terminalTamamlandi(s: TerminalSekmesi) {
    setPrompt('');
    ek.temizle();
    onTerminal?.(s);
  }

  async function terminaldeAc() {
    if (!terminalAcilabilir || onTerminal === undefined) return;
    setHata(null);
    setBilgi(null);
    // Çalışanın hesabı; proje sorumlusu çalışanda kimliği proje kimliğidir, değilse Proje kutusu.
    const hedefProje = seciliCalisan?.tur === 'proje' ? seciliCalisan.id : projeId === '' ? undefined : projeId;
    const s = await trm.ac(prompt, {
      hesapId: seciliCalisan?.hesapId,
      projeId: hedefProje,
      projeAd: projeler.find((p) => p.id === hedefProje)?.ad,
      ekler: ek.tamamIdleri,
    });
    if (s === null) return;
    terminalTamamlandi(s);
  }

  async function gonder(yineDeCalistir: boolean) {
    // Terminal kuralındaki Kime yalnız terminal açılabilirken bilinçli kaçışla SDK'ya gider (kayıt modu, bilinmeyen çalışan yok).
    if (!gonderilebilir || (terminalIsi && !terminalAcik)) return;
    // Kaçış yolunda Model/Düşünme gizli: varsayılanlarla gider.
    const ayar = secim.tur === 'calisan' && !terminalIsi;
    const temel = gonderimIstegi({ secim, prompt, projeId, model: ayar ? model.trim() : '',
      ...(ayar ? { effort } : {}), yine: yineDeCalistir });
    const istekGovdesi = ek.tamamIdleri.length === 0 ? temel : { ...temel, params: { ...temel.params, ekler: ek.tamamIdleri } };
    setMesgul(true);
    setHata(null);
    setBilgi(null);
    const s = istekGovdesi.metot === 'gm.planla'
      ? await istemci.cagir('gm.planla', istekGovdesi.params, GmSonucuSemasi)
      : await istemci.cagir('gorev.olustur', istekGovdesi.params, GorevOlusturSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      if (yineGerekliMi(s.kod)) setYine({ kod: s.kod, mesaj: s.mesaj });
      else setHata(hataMetni(s));
      return;
    }
    const sonuc = s.veri;
    // GM kapalıyken yalnız Kime/açık yetenek tıklamayla sürer (§11.1).
    if ('tur' in sonuc && sonuc.tur === 'gm_kapali' && secim.tur !== 'gm' && yineGerekliMi(sonuc.neden)) {
      setYine({ kod: sonuc.neden, mesaj: KAPALI_NEDENLER[sonuc.neden] ?? '' });
      return;
    }
    if ('tur' in sonuc && sonuc.tur === 'gorev' && sonuc.durum === 'plan_bekliyor') {
      olaylar.planEkle(sonuc);
    }
    setYine(null);
    const basladi = 'tur' in sonuc ? sonuc.tur === 'gorev' : true;
    // Uygulanamayan GM sonucu (kullanıcı hatası, GM kapalı, desteklenmiyor) başarı değil hata olarak görünür.
    if (basladi) setBilgi('tur' in sonuc ? gmSonucMetni(sonuc) : 'Görev verildi.');
    else if ('tur' in sonuc) setHata(gmSonucMetni(sonuc));
    if (basladi) {
      setPrompt('');
      ek.temizle();
      trm.sifirla(); // SDK kaçışı: açık yeni proje kartı kapanır, bekleyen onay reddedilir
    }
  }

  // Çalışan seçimi ve Model kutusu odağı saklanmış model listesini yeniden okur (salt-okuma; yoklama tetiklemez),
  // böylece Hesaplar ya da kota çubuğundaki yoklamanın yazdığı liste yeniden başlatmadan görünür.
  function kimeSec(yeni: KimeSecimi) {
    setSecim(yeni);
    setYine(null);
    trm.sifirla();
    if (yeni.tur === 'calisan' && !kayitModu) kadro.yenile();
  }

  function tus(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    const kisayol = e.ctrlKey || e.metaKey;
    if (e.key !== 'Enter' || e.shiftKey || e.altKey || (!kisayol && !terminalAcik)) return;
    e.preventDefault();
    // Enter terminal; Ctrl/Cmd+Enter bilinçli SDK kaçışı (terminal açılamıyorsa gonder kendisi reddeder).
    if (kisayol) void gonder(false);
    else void terminaldeAc();
  }

  const ikinciSatir = secim.tur !== 'gm' || rozet !== null;
  return (
    <section className={`composer${ek.suruklemede ? ' ek-surukle' : ''}`} aria-label="Görev ver" {...ek.surukle}>
      <div className="cmp-ust">
        <EkCipleri ek={ek} kayitModu={kayitModu} />
        {!kayitModu && kadro.hata !== null && sahne.hata !== null && (
          <p className="ipucu" role="status">Çalışan listesi alınamadı: {kadro.hata}</p>
        )}
        {seciliPasif && secim.tur === 'yetenek' && <p className="uyari-kutusu" role="status">Bu yetenek şu an hazır değil; gerekçe seçenekte yazıyor.</p>}
        {yine !== null && (
          <YineDeCalistirKutusu bekleyen={yine} mesgul={mesgul} onOnay={() => void gonder(true)} onVazgec={() => setYine(null)} />
        )}
        {terminalEngeli !== null && <p className="uyari-kutusu" role="status">{terminalEngeli}</p>}
        {hata !== null && <p role="alert" className="hata">{hata}</p>}
        {bilgi !== null && <p role="status" className="basari">{bilgi}</p>}
      </div>
      <div className="cmp-cubuk">
        <label className="cmp-kime">
          <span className="cmp-etiket" aria-hidden="true">Kime</span>
          <select aria-label="Kime" value={kimeDegeri(secim)} onChange={(e) => kimeSec(kimeAyristir(e.target.value))}>
            <option value="gm">{GM_ETIKETI}</option>
            {secenekler.length > 0 && (
              <optgroup label="Yetenek">
                {secenekler.map((y) => (
                  <option key={y.id} value={`yetenek:${y.id}`} disabled={y.pasif}>{y.pasif ? `${y.ad} (pasif: ${y.gerekce ?? ''})` : y.ad}</option>
                ))}
              </optgroup>
            )}
            {calisanlar.length > 0 && (
              <optgroup label="Çalışan">
                {calisanlar.map((c) => <option key={c.id} value={`calisan:${c.id}`}>{c.etiket}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <textarea
          className="cmp-metin"
          aria-label="Görev metni"
          rows={1}
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value);
            if (e.target.value.trim() === '' || trm.yeniOnay !== null) trm.sifirla();
          }}
          onKeyDown={tus}
          onPaste={ek.yapistir}
          placeholder="Ne yapılsın?"
          title={terminalAcik ? 'Enter: terminalde ver · Shift+Enter: yeni satır · Ctrl/Cmd+Enter: arka planda (SDK)' : terminalIsi ? undefined : 'Ctrl/Cmd+Enter ile gönder'}
        />
        <EkDugmesi ek={ek} kayitModu={kayitModu} />
        {terminalAcik && (
          <button type="button" className="cmp-gonder" disabled={!terminalAcilabilir} onClick={() => void terminaldeAc()}>Terminalde aç</button>
        )}
        {terminalAcik && (
          <button type="button" className="cmp-gonder cmp-ikincil" disabled={!gonderilebilir} onClick={() => void gonder(false)}
            title={arkaPlanAciklamasi(secim.tur === 'gm')}>{secim.tur === 'gm' ? 'Planla (arka planda)' : 'Arka planda'}</button>
        )}
        {!terminalIsi && (
          <button type="button" className="cmp-gonder" disabled={!gonderilebilir} onClick={() => void gonder(false)}>Görevi ver</button>
        )}
      </div>
      {terminalAcik && (
        <SecimCipi t={trm} istemci={istemci} soru={prompt} kayitModu={kayitModu} ekler={ek.tamamIdleri}
          onTerminal={terminalTamamlandi}
          projeler={projeler.filter((p) => p.yerel).map((p) => ({ id: p.id, ad: p.ad }))} />
      )}
      {ikinciSatir && (
        <div className="cmp-alt">
          {rozet !== null && !kayitModu && <span className={`rozet ${rozet.renk}`} role="status">{rozet.etiket}</span>}
          {secim.tur !== 'gm' && (
            <label>
              <span className="cmp-etiket" aria-hidden="true">Proje</span>
              <select aria-label="Proje" value={projeId} onChange={(e) => { setProjeId(e.target.value); trm.sifirla(); }} disabled={kayitModu}>
                <option value="">{kayitModu ? 'Kayıt modunda gizli' : 'Belirtme'}</option>
                {projeler.map((p) => <option key={p.id} value={p.id}>{p.ad}</option>)}
              </select>
            </label>
          )}
          {secim.tur === 'calisan' && !terminalIsi && (
            <>
              <label>
                <span className="cmp-etiket" aria-hidden="true">Model</span>
                <input aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)} onFocus={() => kadro.yenile()}
                  placeholder="isteğe bağlı yükseltme"
                  aria-invalid={!modelGecerli} aria-describedby={modelGecerli ? undefined : 'cmp-model-ipucu'}
                  list={modeller === null ? undefined : 'cmp-model-listesi'} />
              </label>
              {modeller !== null && (
                <datalist id="cmp-model-listesi">
                  {modeller.map((m) => <option key={m.deger} value={m.deger} label={m.ad === '' ? m.deger : m.ad} />)}
                </datalist>
              )}
              {!modelGecerli && <span className="ipucu" id="cmp-model-ipucu" role="status">Model adı geçersiz</span>}
              <label>
                <span className="cmp-etiket" aria-hidden="true">Düşünme</span>
                <select aria-label="Düşünme" value={effort} onChange={(e) => setEffort(e.target.value as Effort | '')}>
                  {EFFORT_SECENEKLERI.map((x) => (
                    <option key={x.deger} value={x.deger} disabled={!effortDesteklenir(modeller, model.trim(), x.deger)}>{x.etiket}</option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
      )}
    </section>
  );
}
