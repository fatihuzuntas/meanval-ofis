// Telefondan verilen işin kartı: durum zinciri, olay akışı, sonuç, kuyruktakini iptal,
// bitmiş işe yanıt (aynı konuşma sürer; ajan seçenekli soru sorduysa seçenek düğmeleri).
import { useId, useState, type ReactElement } from 'react';
import { EK_TEL_ADET, IS_YANIT_SINIRI, isGecerliSecimler, isSecimMetni } from '@ofis/mobil-protokol';
import type { HazirFoto } from '../cekirdek/foto.js';
import { MAC_SONU, SON_DURUMLAR, type IsKarti, type IsKartiDurumu } from '../cekirdek/durum.js';
import { useAnlik, useIstemci } from '../bilesenler/CepBaglami.js';
import { AcilirSatir } from '../bilesenler/AcilirSatir.js';
import { FotoEkleyici } from '../bilesenler/FotoEkleyici.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { DurumRozeti, IS_DURUM_ETIKETI, kodMetni, saatMetni, tarihSaatMetni } from '../bilesenler/Rozet.js';
import { secimDegistir, SoruSecimi } from '../bilesenler/SoruSecimi.js';
import { YalinDurdur, yanitDurumu } from './MasaIsleri.js';

const ZINCIR: readonly { durumlar: readonly IsKartiDurumu[]; etiket: string }[] = [
  { durumlar: ['telefonda'], etiket: 'Telefon' },
  { durumlar: ['rolede'], etiket: 'Röle' },
  { durumlar: ['mac_aldi', 'planlandi', 'plan_bekliyor'], etiket: 'Mac' },
  { durumlar: ['calisiyor', 'onay_bekliyor'], etiket: 'Çalışıyor' },
  { durumlar: ['bitti', 'hata', 'iptal', 'ret', 'belirsiz', 'suresi_doldu'], etiket: 'Sonuç' },
];

// Mac'e ulaşmış (gorevId'li) işte `is.iptal` hep `baslamis` döner: o iş durdurmayla kesilir (terminal dahil).
const IPTAL_EDILEBILIR: ReadonlySet<IsKartiDurumu> = new Set(['telefonda', 'rolede', 'mac_aldi']);

function DurumZinciri(p: { durum: IsKartiDurumu }): ReactElement {
  const sira = ZINCIR.findIndex((z) => z.durumlar.includes(p.durum));
  return (
    <ol className="c-zincir" aria-label="Durum zinciri">
      {ZINCIR.map((z, i) => (
        <li key={z.etiket} data-durum={i < sira ? 'gecti' : i === sira ? 'simdi' : 'bekliyor'} aria-current={i === sira ? 'step' : undefined}>
          <span className="c-zincir-nokta" aria-hidden="true" />
          {z.etiket}
        </li>
      ))}
    </ol>
  );
}

/** Bitmiş işe yanıt: verilen yanıtlar ve (iş Mac'te bittiyse) yeni yanıt alanı. */
function IsYanitlari(p: { k: IsKarti }): ReactElement | null {
  const { k } = p;
  const istemci = useIstemci();
  const a = useAnlik();
  const kimlik = useId();
  const [metin, setMetin] = useState('');
  const [secimler, setSecimler] = useState<string[][]>([]);
  const [gonderiliyor, setGonderiliyor] = useState(false);
  const [hata, setHata] = useState(false);
  const [fotolar, setFotolar] = useState<HazirFoto[]>([]);
  const [fotoMesgul, setFotoMesgul] = useState(false);
  const gorevId = k.gorevId;
  if (k.gizli === true || gorevId === undefined) return null;
  const yanitlar = k.yanitlar ?? [];
  const acik = MAC_SONU.has(k.durum);
  if (yanitlar.length === 0 && !acik) return null;
  const soru = k.soru;
  const gecerli = soru === undefined ? [] : isGecerliSecimler(soru, secimler);
  const secimVar = gecerli.some((l) => l.length > 0);
  function sec(i: number, etiket: string): void {
    if (soru === undefined) return;
    setSecimler((eski) => secimDegistir(soru, eski, i, etiket));
  }
  async function gonder(mesaj: string): Promise<void> {
    if (gorevId === undefined || mesaj.trim() === '' || fotoMesgul) return;
    if (mesaj.trim().length > IS_YANIT_SINIRI) {
      setHata(true);
      return;
    }
    setGonderiliyor(true);
    setHata(false);
    try {
      if (fotolar.length === 0) await istemci.isYanitla(k.islemId, gorevId, mesaj);
      else await istemci.isYanitla(k.islemId, gorevId, mesaj, fotolar);
      setMetin('');
      setFotolar([]);
      setSecimler([]);
    } catch {
      setHata(true);
    } finally {
      setGonderiliyor(false);
    }
  }
  return (
    <div className="c-yanitlar">
      {yanitlar.length === 0 ? null : (
        <ol className="c-olaylar" aria-label="Yanıtların">
          {yanitlar.map((y) => {
            const d = yanitDurumu(a.islemler[y.islemId]);
            return (
              <li key={y.islemId}>
                <span className="c-saat">{saatMetni(y.zaman)}</span> <strong>Sen:</strong> {y.metin}
                {y.foto === undefined ? null : ` · ${y.foto} fotoğraf`}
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
          {soru === undefined ? null : <SoruSecimi soru={soru} secimler={gecerli} sec={sec} />}
          <label htmlFor={`${kimlik}-yanit`}>{soru !== undefined ? 'Not ya da başka bir cevap (isteğe bağlı)' : k.terminal === true ? 'Aynı terminalde devam et' : 'Yanıt yaz'}</label>
          <textarea
            id={`${kimlik}-yanit`}
            value={metin}
            maxLength={IS_YANIT_SINIRI}
            rows={3}
            placeholder={soru === undefined ? 'Örn. 1. seçenekle devam et' : 'Seçeneklerde olmayan bir şey istiyorsan yaz'}
            onChange={(e) => setMetin(e.target.value)}
          />
          <FotoEkleyici fotolar={fotolar} degistir={setFotolar} devreDisi={a.kayit.acik || gonderiliyor} mesgul={setFotoMesgul} enCok={EK_TEL_ADET - (k.foto?.adet ?? 0)} />
          {hata ? <span role="alert">Yanıt gönderilemedi (çok uzunsa notu kısalt).</span> : null}
          {soru === undefined ? (
            <button type="submit" className="c-dugme c-dugme-ana" disabled={gonderiliyor || fotoMesgul || metin.trim() === ''}>
              <Ikon ad="gonder" /> {k.terminal === true ? 'Gönder, terminal devam etsin' : 'Gönder, devam etsin'}
            </button>
          ) : (
            <div className="c-eylemler">
              <button type="submit" className="c-dugme c-dugme-ana" disabled={gonderiliyor || fotoMesgul || !secimVar}>
                <Ikon ad="onay" /> Seçimi gönder
              </button>
              <button type="button" className="c-dugme" disabled={gonderiliyor || fotoMesgul || metin.trim() === ''} onClick={() => void gonder(metin)}>
                Yalnız yazdığımı gönder
              </button>
            </div>
          )}
        </form>
      )}
    </div>
  );
}

/** Fotoğraf ilerlemesi: telefonda yerel hesaplanır (giden/parça); yanıtta ilgili işlem gönderiliyorsa da gösterilir. */
function FotoDurumu(p: { k: IsKarti }): ReactElement | null {
  const { k } = p;
  const a = useAnlik();
  const foto = k.foto;
  if (foto === undefined) return null;
  const yanitGidiyor = (k.yanitlar ?? []).some((y) => y.foto !== undefined && a.islemler[y.islemId]?.durum === 'gonderiliyor');
  const gidiyor = !foto.hata && foto.giden < foto.parca && (k.durum === 'telefonda' || yanitGidiyor);
  return (
    <p className="t-meta">
      <Ikon ad="klasor" /> {foto.adet} fotoğraf
      {gidiyor ? <span role="status"> · Fotoğraflar gönderiliyor {foto.giden}/{foto.parca}</span> : null}
      {foto.hata === true ? <span role="alert"> · Fotoğraf gönderilemedi</span> : null}
    </p>
  );
}

export function IsKartiGorunumu(p: { k: IsKarti; vurgu: boolean }): ReactElement {
  const { k } = p;
  const istemci = useIstemci();
  const a = useAnlik();
  const [iptalId, setIptalId] = useState<string | null>(null);
  const [deneme, setDeneme] = useState<'hazir' | 'gonderiliyor' | 'gonderildi' | 'hata'>('hazir');
  const [kaldir, setKaldir] = useState(false);
  const e = IS_DURUM_ETIKETI[k.durum];
  const proje = k.projeId === undefined ? null : (a.projeler?.projeler.find((x) => x.id === k.projeId)?.ad ?? k.projeId);
  const iptalKaydi = iptalId === null ? undefined : a.islemler[iptalId];
  const son = SON_DURUMLAR.has(k.durum);
  const durdurulur = k.gorevId !== undefined && !son;
  const gizli = k.gizli === true;
  const yenidenGonderilir = son && !gizli && k.metin.trim() !== '';
  const aciklama = kodMetni(k.kod) ?? (gizli ? null : (k.mesaj ?? null));
  async function yenidenDene(): Promise<void> {
    setDeneme('gonderiliyor');
    try {
      await istemci.isGonder({
        metin: k.metin,
        kaynak: 'elle',
        ...(k.projeId === undefined ? {} : { projeId: k.projeId }),
        ...(k.calisanId === undefined ? {} : { calisanId: k.calisanId }),
      });
      setDeneme('gonderildi');
    } catch {
      setDeneme('hata');
    }
  }
  return (
    <AcilirSatir
      kimlik={k.islemId}
      dikkat={k.durum === 'onay_bekliyor' || k.durum === 'plan_bekliyor'}
      odak={p.vurgu}
      kok={{ 'data-son': String(SON_DURUMLAR.has(k.durum)), 'data-gorev-id': k.gorevId, 'data-odak': p.vurgu ? 'evet' : undefined }}
      ozet={<DurumRozeti ton={e.ton} etiket={e.etiket} {...(e.ikon === undefined ? {} : { ikon: e.ikon })} />}
      baslik={gizli ? 'İş (kayıt modunda içerik gizlendi)' : (k.baslik ?? k.metin.slice(0, 140))}
    >
      {gizli ? null : <p className="c-govde">{k.baslik ?? k.metin.slice(0, 140)}</p>}
      <p className="t-meta">
        {proje === null || gizli ? null : <><Ikon ad="klasor" /> {proje} · </>}
        {k.terminal === true ? 'Terminal · ' : null}
        {tarihSaatMetni(k.olusturuldu)}
      </p>
      <DurumZinciri durum={k.durum} />
      {aciklama === null ? null : <p className="c-govde">{aciklama}</p>}
      <FotoDurumu k={k} />
      {gizli || k.adimlar === undefined || k.adimlar.length === 0 ? null : (
        <ul className="t-cipler" aria-label="Çalışanlar">
          {k.adimlar.map((s) => (
            <li key={s.calisanId} className="t-cip">
              {s.calisanId}: {s.durum}
            </li>
          ))}
        </ul>
      )}
      {gizli || k.ozet === undefined ? null : (
        <div className="c-sonuc">
          <h4>{SON_DURUMLAR.has(k.durum) ? 'Sonuç' : 'Önceki sonuç'}</h4>
          <p className="c-govde">{k.ozet}</p>
        </div>
      )}
      {gizli || k.olaylar.length === 0 ? null : (
        <details className="t-acilir">
          <summary>Olay akışı ({k.olaylar.length})</summary>
          <ol className="c-olaylar">
            {k.olaylar.slice(-30).map((o, i) => (
              <li key={`${o.ts}-${i}`}>
                <span className="c-saat">{saatMetni(o.ts)}</span> <strong>{o.tur}</strong> {o.ozet}
              </li>
            ))}
          </ol>
        </details>
      )}
      <IsYanitlari k={k} />
      {!gizli && k.metin !== (k.baslik ?? k.metin.slice(0, 140)) ? (
        <details className="t-acilir">
          <summary>Gönderilen metin</summary>
          <p className="c-govde">{k.metin}</p>
        </details>
      ) : null}
      {durdurulur && k.gorevId !== undefined ? <YalinDurdur gorevId={k.gorevId} /> : null}
      {!durdurulur && IPTAL_EDILEBILIR.has(k.durum) ? (
        <div className="c-eylemler">
          <button
            type="button"
            className="c-dugme"
            disabled={iptalId !== null}
            onClick={() => void istemci.isIptal(k.islemId).then(setIptalId)}
          >
            <Ikon ad="carpi" /> {iptalId === null ? 'Kuyruktan iptal et' : 'İptal istendi'}
          </button>
          {iptalKaydi?.durum === 'ret' ? <span className="t-meta">{kodMetni(iptalKaydi.kod)}</span> : null}
        </div>
      ) : null}
      {yenidenGonderilir && k.foto !== undefined ? (
        <p className="t-meta">Fotoğraflar telefonda saklanmaz; işi fotoğraflarıyla İş ver ekranından yeniden gönder.</p>
      ) : null}
      {!son ? null : (
        <div className="c-eylemler">
          {!yenidenGonderilir || k.foto !== undefined ? null : deneme === 'gonderildi' ? (
            <span className="t-meta" role="status">Yeni iş kartı oluşturuldu.</span>
          ) : (
            <button type="button" className="c-dugme" disabled={deneme === 'gonderiliyor'} onClick={() => void yenidenDene()}>
              <Ikon ad="dongu" /> {k.durum === 'ret' ? 'Yeniden dene' : 'Baştan yeniden gönder'}
            </button>
          )}
          {kaldir ? (
            <>
              <button type="button" className="c-dugme c-dugme-tehlike" onClick={() => void istemci.isKartlariniKaldir([k.islemId])}>
                <Ikon ad="carpi" /> Evet, kaldır
              </button>
              <button type="button" className="c-dugme" onClick={() => setKaldir(false)}>Vazgeç</button>
            </>
          ) : (
            <button type="button" className="c-dugme" onClick={() => setKaldir(true)}>
              <Ikon ad="carpi" /> Listeden kaldır
            </button>
          )}
          {deneme === 'hata' ? <span role="alert">İş kaydedilemedi.</span> : null}
        </div>
      )}
    </AcilirSatir>
  );
}

