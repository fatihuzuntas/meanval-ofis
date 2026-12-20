// Kişisel finans yerel raporu (öneri 2): para birimi başına kategori dökümü ve hazır sorular.
// Veri host'un `kfinans.rapor` hesabıdır; hiçbir alan sağlayıcıya gitmez.
import { useId, useState } from 'react';
import type { KfinansParaRaporu, KfinansRapor } from '@ofis/contracts';
import { paraMetni } from '../../ortak/bicim.js';
import { ayAdi, farkMetni, HAZIR_SORULAR, yerelYanit, type HazirSoru } from './kfinansRapor.js';

const YON_ADI = { gelir: 'Gelir', gider: 'Gider' } as const;

function DokumTablosu({ p, oncekiAd }: { p: KfinansParaRaporu; oncekiAd: string }) {
  const baslikId = useId();
  return (
    <div role="region" aria-labelledby={baslikId}>
      <table>
        <caption id={baslikId}>{p.paraBirimi} · kategori dökümü</caption>
        <thead>
          <tr>
            <th scope="col">Kategori</th><th scope="col">Yön</th><th scope="col">Bu ay</th>
            <th scope="col">Hareket</th><th scope="col">{oncekiAd}</th><th scope="col">Fark</th>
          </tr>
        </thead>
        <tbody>{p.kategoriler.map((k) => (
          <tr key={`${k.yon}:${k.kategori}`}>
            <th scope="row">{k.kategori}</th><td>{YON_ADI[k.yon]}</td>
            <td>{paraMetni(k.tutarKurus, p.paraBirimi)}</td><td>{k.adet}</td>
            <td>{paraMetni(k.oncekiKurus, p.paraBirimi)}</td><td>{farkMetni(k.tutarKurus - k.oncekiKurus, p.paraBirimi)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function FinansRaporu({ rapor, alinamadi = false }: { rapor: KfinansRapor | null; alinamadi?: boolean }) {
  const [soru, setSoru] = useState<HazirSoru | null>(null);
  // Yanıt her çizimde güncel rapordan türetilir; hareket eklenince/silinince bayatlamaz.
  const yanit = soru === null || rapor === null ? null : yerelYanit(soru, rapor);
  const oncekiAd = rapor === null ? '' : ayAdi(rapor.oncekiAy);

  return (
    <section className="kart" aria-label="Yerel rapor">
      <h3>Yerel rapor</h3>
      <p className="ipucu">Hesap bu cihazda, kasadaki hareketlerden yapılır. Finans verisi hiçbir AI sağlayıcısına gönderilmez.</p>
      {rapor === null ? <p className="ipucu">{alinamadi ? 'Rapor alınamadı; nedeni yukarıda.' : 'Rapor yükleniyor…'}</p>
        : rapor.paraBirimleri.length === 0 ? <p className="ipucu">{ayAdi(rapor.ay)} ve {oncekiAd} içinde hareket yok.</p>
          : rapor.paraBirimleri.map((p) => <DokumTablosu key={p.paraBirimi} p={p} oncekiAd={oncekiAd} />)}
      <h4>Hazır sorular</h4>
      <div className="satir-dugmeler">
        {HAZIR_SORULAR.map((s) => (
          <button key={s.id} type="button" className={soru === s.id ? 'secili' : 'ikincil'} aria-pressed={soru === s.id}
            disabled={rapor === null} onClick={() => setSoru(s.id)}>{s.metin}</button>
        ))}
      </div>
      <div role="region" aria-label="Yerel yanıt" aria-live="polite">
        {yanit !== null && <ul>{yanit.map((satir, i) => <li key={i}>{satir}</li>)}</ul>}
      </div>
    </section>
  );
}
