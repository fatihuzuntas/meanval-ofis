// Masaüstü işleri (Mac'ten is.liste): durum, olay akışı, sonuç; durdur / durdur ve yönlendir; bitmiş işe yanıt.
// Hassas ya da kayıt modundaki iş içeriksiz gelir (gizli): yalnız durdurulabilir.
import { useCallback, useEffect, useId, useState, type ReactElement } from 'react';
import { IS_YANIT_SINIRI, isGecerliSecimler, isSecimMetni, type MasaIsi } from '@ofis/mobil-protokol';
import type { IslemKaydi } from '../cekirdek/durum.js';
import { useAnlik, useIstemci } from '../bilesenler/CepBaglami.js';
import { AcilirSatir } from '../bilesenler/AcilirSatir.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { DurumRozeti, IS_DURUM_ETIKETI, kodMetni, saatMetni, Serit, tarihSaatMetni } from '../bilesenler/Rozet.js';
import { secimDegistir, SoruSecimi } from '../bilesenler/SoruSecimi.js';

const DURDURULABILIR: ReadonlySet<MasaIsi['asama']> = new Set(['planlandi', 'calisiyor', 'onay_bekliyor']);
const YANITLANABILIR: ReadonlySet<MasaIsi['asama']> = new Set(['bitti', 'hata', 'iptal']);
/** Masaüstü işinin son aşamaları (süren iş değil). */
export const MASA_SON: ReadonlySet<MasaIsi['asama']> = YANITLANABILIR;

/** İşlemin teslim durumu; kayıt budanmışsa boş. Mac'in özgül ret metni koddan önce gelir. */
export function yanitDurumu(i: IslemKaydi | undefined): string | null {
  if (i === undefined) return null;
  if (i.durum === 'gonderiliyor') return 'Gönderiliyor';
  if (i.durum === 'rolede') return 'Mac bekleniyor';
  if (i.durum === 'tamam' || i.durum === 'zaten') return 'Mac aldı';
  if (i.durum === 'suresi_doldu') return 'Süresi doldu';
  return (i.kod === 'surdurulemez' ? i.mesaj : undefined) ?? kodMetni(i.kod) ?? i.mesaj ?? 'İşlenemedi';
}

/** Yalın durdurma: iki adımlı düğme (confirm() yok); PIN istemez. */
export function YalinDurdur(p: { gorevId: string }): ReactElement {
  const istemci = useIstemci();
  const a = useAnlik();
  const [onay, setOnay] = useState(false);
  const [islemId, setIslemId] = useState<string | null>(null);
  const [hata, setHata] = useState(false);
  const [gonderiliyor, setGonderiliyor] = useState(false);
  const kayit = islemId === null ? undefined : a.islemler[islemId];
  const durum = yanitDurumu(kayit);
  const bekliyor = kayit?.durum === 'gonderiliyor' || kayit?.durum === 'rolede';
  async function gonder(): Promise<void> {
    // Çift dokunuş ikinci durdurma isteği üretmesin.
    if (gonderiliyor) return;
    setGonderiliyor(true);
    setHata(false);
    try {
      setIslemId(await istemci.isDurdur(p.gorevId));
    } catch {
      setHata(true);
    } finally {
      setGonderiliyor(false);
    }
    setOnay(false);
  }
  return (
    <div className="c-eylemler">
      {onay ? (
        <>
          <button type="button" className="c-dugme c-dugme-tehlike" disabled={gonderiliyor} onClick={() => void gonder()}>
            <Ikon ad="carpi" /> Evet, durdur
          </button>
          <button type="button" className="c-dugme" onClick={() => setOnay(false)}>
            Vazgeç
          </button>
        </>
      ) : (
        <button type="button" className="c-dugme" disabled={bekliyor} onClick={() => setOnay(true)}>
          <Ikon ad="carpi" /> Durdur
        </button>
      )}
      {durum === null ? null : <span className="t-meta" role="status">Durdurma: {durum}</span>}
      {hata ? <span role="alert">İstek gönderilemedi.</span> : null}
    </div>
  );
}

/** Durdurma alanı; çalışan, içeriği açık işte ayrıca "durdur ve yönlendir" (PIN istemez, 4 Ara). */
function Durdurma(p: { is: MasaIsi }): ReactElement | null {
  const { is } = p;
  const istemci = useIstemci();
  const a = useAnlik();
  const kimlik = useId();
  const [metin, setMetin] = useState('');
  const [yonlendirId, setYonlendirId] = useState<string | null>(null);
  const [hata, setHata] = useState(false);
  if (!DURDURULABILIR.has(is.asama)) return null;
  const yonlendir = yonlendirId === null ? null : yanitDurumu(a.islemler[yonlendirId]);
  const yonlendirilebilir = is.asama === 'calisiyor' && !is.gizli;
  async function gonder(gorevMetin: string): Promise<void> {
    setHata(false);
    try {
      setYonlendirId(await istemci.isDurdur(is.gorevId, gorevMetin));
      setMetin('');
    } catch {
      setHata(true);
    }
  }
  return (
    <div className="c-yanitlar">
      <YalinDurdur gorevId={is.gorevId} />
      {!yonlendirilebilir ? null : (
        <details className="t-acilir">
          <summary>Durdur ve yönlendir</summary>
          <form
            className="c-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (metin.trim() !== '') void gonder(metin.trim());
            }}
          >
            <fieldset className="c-alan-grubu" disabled={a.kayit.acik}>
              <label htmlFor={`${kimlik}-yon`}>Yeni yönlendirme</label>
              <textarea id={`${kimlik}-yon`} value={metin} maxLength={IS_YANIT_SINIRI} rows={3} placeholder="Örn. Şunu bırak, şuna odaklan" onChange={(e) => setMetin(e.target.value)} />
              <button type="submit" className="c-dugme c-dugme-ana" disabled={metin.trim() === ''}>
                <Ikon ad="gonder" /> Durdur ve yönlendir
              </button>
            </fieldset>
          </form>
          {yonlendir === null ? null : <p className="t-meta" role="status">Yönlendirme: {yonlendir}</p>}
          {hata ? <span role="alert">İstek gönderilemedi.</span> : null}
        </details>
      )}
    </div>
  );
}

/**
 * Bitmiş masaüstü işine yanıt: verilen yanıtlar + yanıt formu (PIN istemez). Fotoğraf eklenmez: ekli görev
 * Mac'te özel olur ve telefonda kalıcı gizlenir (Mac de ekli masa yanıtını reddeder).
 */
function Yanit(p: { is: MasaIsi }): ReactElement | null {
  const { is } = p;
  const istemci = useIstemci();
  const a = useAnlik();
  const kimlik = useId();
  const [metin, setMetin] = useState('');
  const [secimler, setSecimler] = useState<string[][]>([]);
  const [gonderiliyor, setGonderiliyor] = useState(false);
  const [hata, setHata] = useState(false);
  if (is.gizli) return null;
  const yanitlar = Object.hasOwn(a.masa.yanitlar, is.gorevId) ? (a.masa.yanitlar[is.gorevId] ?? []) : [];
  const acik = YANITLANABILIR.has(is.asama);
  if (yanitlar.length === 0 && !acik) return null;
  const soru = is.soru;
  const gecerli = soru === undefined ? [] : isGecerliSecimler(soru, secimler);
  const secimVar = gecerli.some((l) => l.length > 0);
  async function gonder(mesaj: string): Promise<void> {
    if (mesaj.trim() === '') return;
    if (mesaj.trim().length > IS_YANIT_SINIRI) {
      setHata(true);
      return;
    }
    setGonderiliyor(true);
    setHata(false);
    try {
      await istemci.masaYanitla(is.gorevId, mesaj);
      setMetin('');
      setSecimler([]);
    } catch {
      setHata(true);
    } finally {
      setGonderiliyor(false);
    }
  }
  const devre = a.kayit.acik || gonderiliyor;
  return (
    <div className="c-yanitlar">
      {yanitlar.length === 0 ? null : (
        <ol className="c-olaylar" aria-label="Yanıtların">
          {yanitlar.map((y) => {
            const d = yanitDurumu(a.islemler[y.islemId]);
            return (
              <li key={y.islemId}>
                <span className="c-saat">{saatMetni(y.zaman)}</span> <strong>Sen:</strong> {y.metin}
                {d === null ? null : <span className="t-meta"> ({d})</span>}
              </li>
            );
          })}
        </ol>
      )}
      {!acik ? null : (
        <form
          className="c-form"
          onSubmit={(e) => {
            e.preventDefault();
            void gonder(soru !== undefined && secimVar ? isSecimMetni(soru, gecerli, metin) : metin);
          }}
        >
          <fieldset className="c-alan-grubu" disabled={a.kayit.acik}>
            {soru === undefined ? null : <SoruSecimi soru={soru} secimler={gecerli} sec={(i, e) => soru && setSecimler((eski) => secimDegistir(soru, eski, i, e))} />}
            <label htmlFor={`${kimlik}-yanit`}>{soru === undefined ? 'Yanıt yaz' : 'Not ya da başka bir cevap (isteğe bağlı)'}</label>
            <textarea
              id={`${kimlik}-yanit`}
              value={metin}
              maxLength={IS_YANIT_SINIRI}
              rows={3}
              placeholder={soru === undefined ? 'Örn. 1. seçenekle devam et' : 'Seçeneklerde olmayan bir şey istiyorsan yaz'}
              onChange={(e) => setMetin(e.target.value)}
            />
            {hata ? <span role="alert">Yanıt gönderilemedi (çok uzunsa notu kısalt).</span> : null}
            {soru === undefined ? (
              <button type="submit" className="c-dugme c-dugme-ana" disabled={devre || metin.trim() === ''}>
                <Ikon ad="gonder" /> Gönder, devam etsin
              </button>
            ) : (
              <div className="c-eylemler">
                <button type="submit" className="c-dugme c-dugme-ana" disabled={devre || !secimVar}>
                  <Ikon ad="onay" /> Seçimi gönder
                </button>
                <button type="button" className="c-dugme" disabled={devre || metin.trim() === ''} onClick={() => void gonder(metin)}>
                  Yalnız yazdığımı gönder
                </button>
              </div>
            )}
          </fieldset>
        </form>
      )}
    </div>
  );
}

/** Terminale gidecek iş metni: başlık ve (varsa) önceki sonuç; proje aynı kalır. */
export function terminalGorevMetni(is: MasaIsi): string {
  const baslik = is.baslik ?? 'Masaüstü görevi';
  const ozet = is.ozet === undefined ? '' : `\n\nÖnceki sonuç:\n${is.ozet}`;
  return `Masaüstünde verilen göreve terminalde devam et: ${baslik}${ozet}`;
}

/** Durdurma bu kadar sürede kesinleşmezse terminale gönderilmez. */
export const TASIMA_BEKLEME_MS = 90_000;

/**
 * "Terminalde yeni görev ver" (iki adım): süren iş önce durdurulur; Mac durdurmayı kabul edip iş listede durmuş
 * görünmeden terminale gönderilmez (yoksa yazar yuvası meşgul döner). Durmuş işte doğrudan gönderilir.
 */
function TerminaleTasi(p: { is: MasaIsi }): ReactElement | null {
  const { is } = p;
  const istemci = useIstemci();
  const a = useAnlik();
  const [onay, setOnay] = useState(false);
  const [durum, setDurum] = useState<'hazir' | 'durduruluyor' | 'gonderiliyor' | 'gonderildi' | 'hata'>('hazir');
  const [durdurId, setDurdurId] = useState<string | null>(null);
  const [hataMetni, setHataMetni] = useState<string | null>(null);
  const suruyor = DURDURULABILIR.has(is.asama);
  const durdurKaydi = durdurId === null ? undefined : a.islemler[durdurId];
  const gonder = useCallback(async (): Promise<void> => {
    setDurum('gonderiliyor');
    try {
      await istemci.isGonder({ metin: terminalGorevMetni(is), kaynak: 'elle', ...(is.projeId === undefined ? {} : { projeId: is.projeId }) });
      setDurum('gonderildi');
    } catch {
      setHataMetni('Gönderilemedi.');
      setDurum('hata');
    }
  }, [istemci, is]);
  // Durdurma sonucu ve listedeki aşama izlenir; ikisi de tamamlanınca gönderilir.
  useEffect(() => {
    if (durum !== 'durduruluyor') return;
    const d = durdurKaydi?.durum;
    if (d === 'ret' || d === 'belirsiz' || d === 'suresi_doldu') {
      setHataMetni(`Görev durdurulamadı${durdurKaydi?.kod === undefined ? '' : `: ${kodMetni(durdurKaydi.kod) ?? ''}`}`);
      setDurum('hata');
      return;
    }
    if ((d === 'tamam' || d === 'zaten') && !suruyor) void gonder();
  }, [durum, durdurKaydi, suruyor, gonder]);
  useEffect(() => {
    if (durum !== 'durduruluyor') return;
    const id = setTimeout(() => { setHataMetni('Görev zamanında durmadı; terminale gönderilmedi.'); setDurum('hata'); }, TASIMA_BEKLEME_MS);
    return () => clearTimeout(id);
  }, [durum]);
  if (is.gizli || a.kayit.acik) return null;
  async function basla(): Promise<void> {
    setOnay(false);
    setHataMetni(null);
    if (!suruyor) { await gonder(); return; }
    setDurum('durduruluyor');
    try {
      setDurdurId(await istemci.isDurdur(is.gorevId));
    } catch {
      setHataMetni('Durdurma isteği gönderilemedi.');
      setDurum('hata');
    }
  }
  if (durum === 'gonderildi') return <p className="t-meta" role="status">Terminale yeni görev olarak gönderildi; Görevler'de terminal satırı olarak görünecek.</p>;
  const mesgul = durum === 'durduruluyor' || durum === 'gonderiliyor';
  return (
    <div className="c-eylemler">
      {onay ? (
        <>
          <button type="button" className="c-dugme c-dugme-ana" onClick={() => void basla()}>
            <Ikon ad="gonder" /> {suruyor ? 'Evet, durdur ve terminalde ver' : 'Evet, terminalde ver'}
          </button>
          <button type="button" className="c-dugme" onClick={() => setOnay(false)}>Vazgeç</button>
        </>
      ) : (
        <button type="button" className="c-dugme" disabled={mesgul} onClick={() => setOnay(true)}>
          <Ikon ad="gonder" /> Terminalde yeni görev ver
        </button>
      )}
      {durum === 'durduruluyor' ? <span className="t-meta" role="status">Görev durduruluyor; durunca terminale gönderilecek.</span> : null}
      {durum === 'hata' && hataMetni !== null ? <span role="alert">{hataMetni}</span> : null}
    </div>
  );
}

export function MasaKarti(p: { is: MasaIsi; vurgu: boolean }): ReactElement {
  const { is } = p;
  const a = useAnlik();
  const e = IS_DURUM_ETIKETI[is.asama === 'alindi' ? 'mac_aldi' : is.asama];
  const proje = is.projeId === undefined ? null : (a.projeler?.projeler.find((x) => x.id === is.projeId)?.ad ?? is.projeId);
  const olaylar = is.gizli || !Object.hasOwn(a.masa.olaylar, is.gorevId) ? [] : (a.masa.olaylar[is.gorevId] ?? []).slice(-30);
  const bitti = YANITLANABILIR.has(is.asama);
  return (
    <AcilirSatir
      kimlik={is.gorevId}
      dikkat={is.asama === 'onay_bekliyor' || (bitti && is.soru !== undefined && !is.gizli)}
      odak={p.vurgu}
      kok={{ 'data-gorev-id': is.gorevId, 'data-odak': p.vurgu ? 'evet' : undefined, 'data-son': String(bitti) }}
      ozet={<DurumRozeti ton={e.ton} etiket={e.etiket} {...(e.ikon === undefined ? {} : { ikon: e.ikon })} />}
      baslik={is.gizli ? 'Masaüstü görevi (içerik gizli)' : (is.baslik ?? 'Masaüstü görevi')}
    >
      {is.gizli ? null : <p className="c-govde">{is.baslik ?? 'Masaüstü görevi'}</p>}
      <p className="t-meta">
        {proje === null || is.gizli ? null : <><Ikon ad="klasor" /> {proje} · </>}
        {tarihSaatMetni(is.olusturuldu)}
      </p>
      {is.gizli || is.adimlar === undefined || is.adimlar.length === 0 ? null : (
        <ul className="t-cipler" aria-label="Çalışanlar">
          {is.adimlar.map((s) => (
            <li key={s.calisanId} className="t-cip">
              {s.calisanId}: {s.durum}
            </li>
          ))}
        </ul>
      )}
      {is.gizli || is.ozet === undefined || !bitti ? null : (
        <div className="c-sonuc">
          <h4>Sonuç</h4>
          <p className="c-govde">{is.ozet}</p>
        </div>
      )}
      {olaylar.length === 0 ? null : (
        <details className="t-acilir">
          <summary>Olay akışı ({olaylar.length})</summary>
          <ol className="c-olaylar">
            {olaylar.map((o, i) => (
              <li key={`${o.ts}-${i}`}>
                <span className="c-saat">{saatMetni(o.ts)}</span> <strong>{o.tur}</strong> {o.ozet}
              </li>
            ))}
          </ol>
        </details>
      )}
      {is.gizli && bitti ? <Serit ton="durgun" ikon="kilit">İçerik gizli; bu iş telefondan yanıtlanamaz.</Serit> : null}
      <Durdurma is={is} />
      <Yanit is={is} />
      <TerminaleTasi is={is} />
    </AcilirSatir>
  );
}
