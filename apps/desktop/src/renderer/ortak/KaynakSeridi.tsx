// Kaynak şeridi: bellek ya da disk normal değilken üstte ince şerit ve "Ayrıntı" (ölçümler + günlük).
// Normalde görünmez; ayrıntıya Bağlantılar'daki "Kaynak durumu" bölümünden de ulaşılır.
import type { KaynakDurumSonucu } from '@ofis/contracts';
import { useKaynak } from '../durum/kaynakDurumu.js';
import { gunlukSatirlari, kaynakSeridi, olcumSatirlari } from './kaynakGosterim.js';
import './serit.css';

export function KaynakAyrintisi({ durum }: { durum: KaynakDurumSonucu }) {
  const gunluk = gunlukSatirlari(durum);
  return (
    <div className="kaynak-ayrinti">
      <dl className="kaynak-olcum">
        {olcumSatirlari(durum).map((o) => (
          <div key={o.ad}><dt>{o.ad}</dt><dd>{o.deger}</dd></div>
        ))}
      </dl>
      <p className="kaynak-gunluk-baslik">Günlük</p>
      {gunluk.length === 0 ? <p className="ipucu">Kayıt yok.</p> : (
        <ul className="kaynak-gunluk" aria-label="Kaynak günlüğü">
          {gunluk.map((g) => <li key={g.anahtar}><time>{g.saat}</time> {g.metin}</li>)}
        </ul>
      )}
    </div>
  );
}

/** Kökte, bağlamdaki son kaynak durumuyla çizilir (ana ve ayrık pencere). */
export function KaynakSeridi() {
  const durum = useKaynak();
  const icerik = durum === null ? null : kaynakSeridi(durum);
  if (durum === null || icerik === null) return null;
  return (
    <section className="kserit" data-ton={icerik.ton === 'hata' ? 'hata' : undefined} aria-label="Kaynak uyarısı">
      {icerik.satirlar.map((m) => (
        <div key={m} className="kserit-satir"><p className="kserit-metin" role="status">{m}</p></div>
      ))}
      <details className="kserit-ayrinti">
        <summary>Ayrıntı</summary>
        <KaynakAyrintisi durum={durum} />
      </details>
    </section>
  );
}

/** Bağlantılar (Sistem) altında her zaman görünen bölüm. */
export function KaynakBolumu() {
  const durum = useKaynak();
  return (
    <section className="t-grup" aria-label="Kaynak durumu">
      <div className="t-grup-ust"><h3 className="t-grup-baslik">Kaynak durumu</h3></div>
      {durum === null ? <p className="ipucu">Kaynak durumu okunamadı.</p> : <KaynakAyrintisi durum={durum} />}
    </section>
  );
}
