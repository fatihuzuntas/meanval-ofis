import { useId, useState } from 'react';
import type { HesapGorunumu } from '@ofis/contracts';
import { zamanMetni } from '../../ortak/bicim.js';
import { Ikon } from '../../tasarim/Ikon.js';
import { goreliZaman } from '../../tasarim/zaman.js';
import { Ipucu } from './Ipucu.js';
import {
  durumMetni, kotaDuzeni, krediGorunumu, satirOzeti, sifirlanmaMetni, ucretsizSifirlamaMetni, type PencereSatiri,
} from './kotaMantik.js';
import './kota.css';

/** Doluluk genişliği CSSOM ile atanır (CSP: inline style özniteliği yok). */
function genislik(yuzde: number): (el: HTMLElement | null) => void {
  return (el) => { if (el !== null) el.style.inlineSize = `${yuzde}%`; };
}

function Satir({ s, simdi, gozlemTs }: { s: PencereSatiri; simdi: number; gozlemTs: number | null }) {
  const yuzde = s.yuzde === null ? 0 : Math.min(100, s.yuzde);
  return (
    <li className="kota-satir" data-ton={s.ton}>
      <Ipucu
        ad={satirOzeti(s, simdi)}
        tetik={<>
          <span className="kota-etiket">{s.uyariSimgesi && <Ikon ad="ucgen" boyut={14} />}{s.etiket}</span>
          <span className="kota-cubuk" aria-hidden="true"><span className="kota-dolu" ref={genislik(yuzde)} /></span>
          <span className="kota-yuzde">{s.yuzde === null ? 'Bilinmiyor' : `%${s.yuzde}`}</span>
          <span className="kota-sifirlanma">{sifirlanmaMetni(s.sifirlanma, simdi)}</span>
        </>}
      >
        <dl className="ipucu-liste">
          <dt>Sıfırlanma</dt><dd>{s.sifirlanma === null ? 'Bilinmiyor' : zamanMetni(s.sifirlanma)}</dd>
          <dt>Kullanım</dt><dd>{s.yuzde === null ? 'Bilinmiyor' : `%${s.yuzde}`}</dd>
          <dt>Pencere</dt><dd><code>{s.ad}</code></dd>
          {s.grup !== null && <><dt>Grup</dt><dd>{s.grup}</dd></>}
          <dt>Durum</dt><dd>{durumMetni(s.durum)}</dd>
          <dt>Son yoklama</dt><dd>{gozlemTs === null ? 'Hiç' : `${goreliZaman(gozlemTs, simdi)} (${zamanMetni(gozlemTs)})`}</dd>
        </dl>
      </Ipucu>
    </li>
  );
}

/** Hesap kartındaki kota paneli: kompakt satırlar, "Tümü" ile grup pencereleri, kredi çipi, son yoklama. */
export function KotaPaneli({ gorunum, simdi }: { gorunum: HesapGorunumu; simdi: number }) {
  const [acik, setAcik] = useState(false);
  const bolum = useId();
  const duzen = kotaDuzeni(gorunum.pencereler);
  const kredi = krediGorunumu(gorunum.kredi);
  const ucretsiz = ucretsizSifirlamaMetni(gorunum.kredi);
  const gizli = duzen.toplam - duzen.kompakt.length;
  const gozlem = gorunum.gozlemTs;
  return (
    <div className="kota-paneli">
      {duzen.toplam === 0 && <p className="ipucu">Kota bilgisi yok — «Yokla» ile sorgula.</p>}
      {!acik && duzen.kompakt.length > 0 && (
        <ul className="kota-liste">{duzen.kompakt.map((s) => <Satir key={s.ad} s={s} simdi={simdi} gozlemTs={gozlem} />)}</ul>
      )}
      {gizli > 0 && (
        <button type="button" className="ikincil kota-tumu" aria-expanded={acik} aria-controls={bolum} onClick={() => setAcik(!acik)}>
          {acik ? 'Daha az göster' : `Tümü (${duzen.toplam})`}
        </button>
      )}
      {acik && (
        <div id={bolum} className="kota-ayrinti">
          {duzen.ana.length + duzen.diger.length > 0 && (
            <ul className="kota-liste">{[...duzen.ana, ...duzen.diger].map((s) => <Satir key={s.ad} s={s} simdi={simdi} gozlemTs={gozlem} />)}</ul>
          )}
          {duzen.gruplar.map((g) => (
            <section key={g.grup} className="kota-grup">
              <h5>{g.grup}</h5>
              <ul className="kota-liste">{g.satirlar.map((s) => <Satir key={s.ad} s={s} simdi={simdi} gozlemTs={gozlem} />)}</ul>
            </section>
          ))}
        </div>
      )}
      {(kredi !== null || ucretsiz !== null) && (
        <div className="kota-kredi">
          {kredi !== null && (
            <Ipucu ad={kredi.etiket} sinif="kota-kredi-ipucu" tetik={<span className="t-rozet" data-ton={kredi.ton}>{kredi.etiket}</span>}>
              <dl className="ipucu-liste">{kredi.satirlar.map(([b, d]) => <div key={b} className="ipucu-cift"><dt>{b}</dt><dd>{d}</dd></div>)}</dl>
            </Ipucu>
          )}
          {kredi?.uyarilar.map((u) => <span key={u} className="t-rozet" data-ton="hata"><Ikon ad="ucgen" boyut={14} />{u}</span>)}
          {ucretsiz !== null && <span className="t-rozet" data-ton="surec">{ucretsiz}</span>}
        </div>
      )}
      {/* Pencere satırları "Hiç" gösterirken tekrar yok; yalnız pencere yoksa özet kalır */}
      {(gozlem !== null || duzen.toplam === 0) && (
        <p className="kota-son t-meta">
          {gozlem === null ? 'Son yoklama: hiç' : <>Son yoklama: <time dateTime={new Date(gozlem).toISOString()} title={zamanMetni(gozlem)}>{goreliZaman(gozlem, simdi)}</time></>}
        </p>
      )}
    </div>
  );
}
