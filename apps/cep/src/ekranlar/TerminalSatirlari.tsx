import { useEffect, useId, useState, type ReactElement } from 'react';
import { IS_YANIT_SINIRI, type TerminalIsDurumu, type TerminalIsi } from '@ofis/mobil-protokol';
import type { IslemKaydi } from '../cekirdek/durum.js';
import { useAnlik, useIstemci, useSimdi } from '../bilesenler/CepBaglami.js';
import { AcilirSatir } from '../bilesenler/AcilirSatir.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { YalinDurdur, yanitDurumu } from './MasaIsleri.js';
import { TerminalEkrani } from './TerminalEkrani.js';
import { TerminalMesgul } from './TerminalMesgul.js';
import { TerminalSonlandir } from './TerminalSonlandir.js';
import { dikkatIster, KES_ONAY_MS, mesgulRozeti, terminalCanli } from '../cekirdek/terminalMesgul.js';
import { DurumRozeti, saatMetni, Serit, tarihSaatMetni, type Ton } from '../bilesenler/Rozet.js';

export const CLAUDE_KOD_ADRESI = 'https://claude.ai/code';

const DURUMLAR: Record<TerminalIsDurumu, { etiket: string; ton: Ton }> = {
  calisiyor: { etiket: 'Çalışıyor', ton: 'surec' },
  onayBekliyor: { etiket: 'Onay bekliyor', ton: 'uyari' },
  yanitBekliyor: { etiket: 'Yanıt bekliyor', ton: 'uyari' },
  bitti: { etiket: 'Bitti', ton: 'iyi' },
  kesildi: { etiket: 'Kesildi', ton: 'durgun' },
};

type Bekleyen = { islemId: string; metin: string };
/** Sonuçlanan gönderim uyarısı: geri kondu, kutu doluydu (metin uyarıda) ya da belirsiz (Mac yazmış olabilir). */
type Uyari = { islemId: string; tur: 'geriKondu' | 'kutuDolu' | 'belirsiz'; metin: string; durum: string };
const UYARI_EN_COK = 3;

/** İşlem kaydına göre gönderimin sonucu; kayıt yoksa ya da yoldaysa bekliyor. */
function gonderimSonucu(d: IslemKaydi['durum'] | undefined): 'bekliyor' | 'tamam' | 'belirsiz' | 'geri' {
  if (d === 'tamam' || d === 'zaten') return 'tamam';
  if (d === 'belirsiz') return 'belirsiz';
  return d === 'ret' || d === 'suresi_doldu' ? 'geri' : 'bekliyor';
}

/** Terminale yanıt (is.yanitla, gorevId = termId): canlıysa PTY'ye yazılır, bitmişse oturum sürdürülür. Mac PIN oturumu istemez (28 Kas). */
function TerminalYaniti(p: { t: TerminalIsi }): ReactElement {
  const istemci = useIstemci();
  const a = useAnlik();
  const kimlik = useId();
  const [metin, setMetin] = useState('');
  // Sonucu belli olmayan tüm gönderimler: ikinci gönderim ilkinin ret takibini düşürmez.
  const [bekleyenler, setBekleyenler] = useState<Bekleyen[]>([]);
  const [sonIslem, setSonIslem] = useState<string | null>(null);
  const [uyarilar, setUyarilar] = useState<Uyari[]>([]);
  const [gonderiliyor, setGonderiliyor] = useState(false);
  const [hata, setHata] = useState(false);
  const [kesOnay, setKesOnay] = useState(false);
  const d = yanitDurumu(sonIslem === null || !Object.hasOwn(a.islemler, sonIslem) ? undefined : a.islemler[sonIslem]);
  useEffect(() => {
    if (!kesOnay) return;
    const id = setTimeout(() => setKesOnay(false), KES_ONAY_MS);
    return () => clearTimeout(id);
  }, [kesOnay]);
  // Reddedilen mesaj kaybolmasın: kutu boşsa geri konur, doluysa uyarıda gösterilir. Belirsizde geri konmaz
  // (Mac yazmış olabilir; yeniden gönderim çift mesaj olur). Her işlem bir kez sonuçlanır.
  useEffect(() => {
    let kutu = metin;
    const kalan: Bekleyen[] = [];
    const yeni: Uyari[] = [];
    for (const b of bekleyenler) {
      const k = Object.hasOwn(a.islemler, b.islemId) ? a.islemler[b.islemId] : undefined;
      const sonuc = gonderimSonucu(k?.durum);
      if (sonuc === 'bekliyor') { kalan.push(b); continue; }
      if (sonuc === 'tamam') continue;
      const durum = yanitDurumu(k) ?? 'İşlenemedi';
      const tur = sonuc === 'belirsiz' ? 'belirsiz' : kutu === '' ? 'geriKondu' : 'kutuDolu';
      if (tur === 'geriKondu') kutu = b.metin;
      yeni.push({ islemId: b.islemId, tur, metin: b.metin, durum });
    }
    if (kalan.length === bekleyenler.length) return;
    setBekleyenler(kalan);
    if (kutu !== metin) setMetin(kutu);
    if (yeni.length > 0) setUyarilar((u) => [...u, ...yeni].slice(-UYARI_EN_COK));
  }, [a.islemler, bekleyenler, metin]);
  async function gonder(kes: boolean): Promise<void> {
    if (gonderiliyor || metin.trim() === '') return;
    setGonderiliyor(true);
    setHata(false);
    setKesOnay(false);
    // Kutuda olmayan metni taşıyan uyarı (kutu doluydu) yeni gönderimde kalır.
    setUyarilar((u) => u.filter((x) => x.tur === 'kutuDolu'));
    const giden = metin;
    try {
      const islemId = kes ? await istemci.isDurdur(p.t.termId, giden) : await istemci.masaYanitla(p.t.termId, giden);
      setBekleyenler((b) => [...b, { islemId, metin: giden }]);
      setSonIslem(islemId);
      setMetin('');
    } catch {
      setHata(true);
    } finally {
      setGonderiliyor(false);
    }
  }
  const yanitlar = Object.hasOwn(a.masa.yanitlar, p.t.termId) ? (a.masa.yanitlar[p.t.termId] ?? []).slice(-5) : [];
  const kesGoster = p.t.durum === 'calisiyor' && !a.kayit.acik && metin.trim() !== '';
  return (
    <>
      {yanitlar.length === 0 ? null : (
        <ol className="c-olaylar" aria-label="Gönderdiklerin">
          {yanitlar.map((y) => {
            const yd = yanitDurumu(Object.hasOwn(a.islemler, y.islemId) ? a.islemler[y.islemId] : undefined);
            return (
              <li key={y.islemId}>
                <span className="c-saat">{saatMetni(y.zaman)}</span> <strong>Sen:</strong> {y.metin === '' ? '(gizli)' : y.metin}
                {yd === null ? null : <span className="t-meta"> ({yd})</span>}
              </li>
            );
          })}
        </ol>
      )}
      <form className="c-form" onSubmit={(e) => { e.preventDefault(); void gonder(false); }}>
        <fieldset className="c-alan-grubu" disabled={a.kayit.acik}>
          <label htmlFor={`${kimlik}-yanit`}>Yanıt yaz</label>
          <textarea id={`${kimlik}-yanit`} value={metin} maxLength={IS_YANIT_SINIRI} rows={3} placeholder="Claude'a iletilecek mesaj" onChange={(e) => setMetin(e.target.value)} />
          {hata ? <span role="alert">Yanıt gönderilemedi.</span> : null}
          {uyarilar.map((u) => (
            <span key={u.islemId} role="alert">
              {u.tur === 'belirsiz' ? "Mac mesajı yazmış olabilir; yeniden göndermeden önce terminal ekranına bak."
                : u.tur === 'geriKondu' ? `Mesaj iletilemedi (${u.durum}). Metin kutuya geri kondu.`
                  : `Mesaj iletilemedi (${u.durum}). Kutu dolu olduğu için geri konmadı: ${u.metin}`}
            </span>
          ))}
          {uyarilar.length === 0 ? null : <button type="button" className="c-dugme" onClick={() => setUyarilar([])}>Uyarıları kapat</button>}
          {d === null ? null : <span className="t-meta" role="status">Yanıt: {d}</span>}
          <button type="submit" className="c-dugme c-dugme-ana" disabled={gonderiliyor || metin.trim() === ''}>
            <Ikon ad="gonder" /> Yanıtla
          </button>
          {!kesGoster ? null : (
            <button type="button" className={kesOnay ? 'c-dugme c-dugme-tehlike' : 'c-dugme'} disabled={gonderiliyor}
              onClick={() => { if (kesOnay) void gonder(true); else setKesOnay(true); }}>
              <Ikon ad="durdur" /> {kesOnay ? 'Emin misin? Kes ve gönder' : 'Kes ve gönder'}
            </button>
          )}
        </fieldset>
      </form>
    </>
  );
}

/** Tek terminal satırı (açılır): durum, meşgul bilgisi, ekran, yanıt, durdur/sonlandır. */
export function TerminalSatiri(p: { t: TerminalIsi; vurgu?: string | null }): ReactElement {
  const { t } = p;
  const a = useAnlik();
  const simdi = useSimdi(30_000);
  const proje = a.projeler?.projeler.find((x) => x.id === t.projeId)?.ad ?? t.projeId;
  const baslik = t.gizli ? 'Terminal (içerik gizli)' : t.hedefTur === 'kisisel'
    ? 'Kişisel terminal' : proje === undefined ? 'Terminal' : `Terminal · ${proje}`;
  const canli = terminalCanli(t);
  return (
    <AcilirSatir
      kimlik={t.termId}
      dikkat={t.durum === 'onayBekliyor' || t.durum === 'yanitBekliyor' || dikkatIster(t, simdi)}
      odak={p.vurgu === t.termId}
      kok={{ 'data-term-id': t.termId, 'data-gorev-id': t.termId, 'data-odak': p.vurgu === t.termId ? 'evet' : undefined }}
      ozet={<DurumRozeti {...(mesgulRozeti(t) ?? DURUMLAR[t.durum])} />}
      baslik={baslik}
    >
      <p className="t-meta">{tarihSaatMetni(t.olusturuldu)} başladı · {saatMetni(t.guncellendi)} güncellendi</p>
      {t.gizli || !canli ? null : <TerminalMesgul t={t} />}
      {t.uzaktan && !t.gizli && !a.kayit.acik && canli ? (
        <a className="c-dugme c-dugme-ana" href={t.adres ?? CLAUDE_KOD_ADRESI} target="_blank" rel="noopener noreferrer">Claude'da aç</a>
      ) : null}
      {t.durum === 'onayBekliyor' && !t.uzaktan ? <Serit ton="uyari" ikon="kalkan">Onay Mac'teki terminalde bekliyor.</Serit> : null}
      {t.gizli || !canli || a.kayit.acik ? null : <TerminalEkrani termId={t.termId} />}
      {t.gizli ? null : <TerminalYaniti t={t} />}
      {t.gizli || !canli ? null : <YalinDurdur gorevId={t.termId} />}
      {t.gizli || !canli || a.kayit.acik ? null : <TerminalSonlandir termId={t.termId} />}
      {t.gizli ? null : <p className="t-meta">{canli ? 'Sonlandırılan oturum' : 'Bu oturum'} Yanıtla ile kaldığı yerden sürer.</p>}
    </AcilirSatir>
  );
}

/** Tüm terminal satırları (Görevler ekranı bunları güne göre ayrı ayrı çizer). */
export function TerminalSatirlari(p: { vurgu?: string | null }): ReactElement | null {
  const terminaller = useAnlik().masa.liste?.terminaller;
  if (terminaller === undefined || terminaller.length === 0) return null;
  return (
    <section aria-label="Terminaller">
      <ul className="c-kartlar">
        {terminaller.map((t) => <li key={t.termId}><TerminalSatiri t={t} vurgu={p.vurgu ?? null} /></li>)}
      </ul>
    </section>
  );
}
