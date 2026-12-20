// Görev kartı: kullanım satırı, bağlam özeti rozeti, MCP uyarıları ve ajanın yapılacaklar listesi.
// Anlam metin + ikonla verilir; renk tek başına anlam taşımaz.
import { KULLANIM_NOTU, kullanimMetni, sikistirmaMetni, tarayiciEylemEtiketi, YAPILACAK_IKONLARI, type KosuBilgileri } from './kosuBilgisi.js';
import { TarayiciGoruntusu } from './TarayiciGoruntusu.js';
import './kosuBilgisi.css';

export function KosuBilgiKarti({ b, gorevId }: { b: KosuBilgileri; gorevId: string }) {
  const bos = b.kullanim === null && b.sikistirmalar.length === 0 && b.mcpUyarilari.length === 0 && b.yapilacaklar === null
    && b.araMesajSayisi === 0 && b.kesmeSayisi === 0 && b.tarayici === null;
  if (bos) return null;
  return (
    <div className="kosu-bilgisi">
      {b.kullanim !== null && <p className="ipucu kosu-kullanim" title={KULLANIM_NOTU}>Son koşu: {kullanimMetni(b.kullanim)}</p>}
      {b.sikistirmalar.length > 0 && (
        <p className="kosu-rozetler">
          {b.sikistirmalar.map((s, i) => <span key={i} className="rozet gri">{sikistirmaMetni(s)}</span>)}
        </p>
      )}
      {(b.araMesajSayisi > 0 || b.kesmeSayisi > 0) && (
        <p className="kosu-rozetler">
          {b.araMesajSayisi > 0 && <span className="rozet gri">Ara mesaj iletildi ({b.araMesajSayisi})</span>}
          {b.kesmeSayisi > 0 && <span className="rozet gri">Tur kesildi ({b.kesmeSayisi})</span>}
        </p>
      )}
      {b.tarayici !== null && (
        <>
          <p className="kosu-tarayici">
            <span className="rozet gri">Tarayıcıda</span>
            <span>{tarayiciEylemEtiketi(b.tarayici.sonEylem)} ({b.tarayici.eylemSayisi} eylem)</span>
            {b.tarayici.sonAdres !== null && <span className="kosu-adres" title={b.tarayici.sonAdres}>{b.tarayici.sonAdres}</span>}
          </p>
          {b.tarayici.reddedilen > 0 && <p className="ipucu">Reddedilen tarayıcı eylemi: {b.tarayici.reddedilen}</p>}
          <TarayiciGoruntusu gorevId={gorevId} tetik={b.tarayici.eylemSayisi} />
        </>
      )}
      {b.mcpUyarilari.map((m) => <p key={m} className="uyari-kutusu" role="status">MCP uyarısı: {m}</p>)}
      {b.yapilacaklar !== null && b.yapilacaklar.length > 0 && (
        <ul className="yapilacaklar" aria-label="Ajanın yapılacaklar listesi">
          {b.yapilacaklar.map((y, i) => {
            const d = YAPILACAK_IKONLARI[y.durum];
            return (
              <li key={`${i}-${y.metin}`} className={`yapilacak ${y.durum}`}>
                <span className="yapilacak-ikon" aria-hidden="true">{d.ikon}</span>
                <span className="yapilacak-durum">{d.etiket}: </span>
                <span>{y.metin}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
