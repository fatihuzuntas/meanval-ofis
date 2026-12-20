// Ortamlar: Coolify uygulamalarının sağlık özeti (salt okunur).
import type { ReactElement } from 'react';
import { useAnlik } from '../bilesenler/CepBaglami.js';
import { EkranBasligi } from '../bilesenler/Kabuk.js';
import { DurumRozeti, tarihSaatMetni, type Ton } from '../bilesenler/Rozet.js';

const SAGLIK: Readonly<Record<'iyi' | 'uyari' | 'hata' | 'bilinmiyor', { etiket: string; ton: Ton }>> = {
  iyi: { etiket: 'Sağlıklı', ton: 'iyi' },
  uyari: { etiket: 'Uyarı', ton: 'uyari' },
  hata: { etiket: 'Hata', ton: 'hata' },
  bilinmiyor: { etiket: 'Bilinmiyor', ton: 'bilinmiyor' },
};
const SIRA = { hata: 0, uyari: 1, bilinmiyor: 2, iyi: 3 } as const;

export function Ortamlar(): ReactElement {
  const o = useAnlik().ortam;
  const liste = [...(o?.uygulamalar ?? [])].sort((x, y) => SIRA[x.saglik] - SIRA[y.saglik] || x.ad.localeCompare(y.ad, 'tr'));
  const sayilar = { hata: 0, uyari: 0, bilinmiyor: 0, iyi: 0 };
  for (const u of liste) sayilar[u.saglik] += 1;
  return (
    <div className="c-ekran">
      <EkranBasligi baslik="Ortamlar" geri="daha" />
      {o === null ? (
        <p className="t-bos">Ortam özeti henüz eşitlenmedi.</p>
      ) : (
        <>
          <ul className="t-sayaclar" aria-label="Sağlık özeti">
            {(['hata', 'uyari', 'iyi'] as const).map((s) => (
              <li key={s} className="t-sayac" data-ton={SAGLIK[s].ton} data-sifir={String(sayilar[s] === 0)}>
                <strong className="t-sayac-sayi">{sayilar[s]}</strong>
                <span className="t-sayac-etiket">{SAGLIK[s].etiket}</span>
              </li>
            ))}
          </ul>
          <p className="t-meta">Güncellendi: {tarihSaatMetni(o.guncellendi)}</p>
          <ul className="c-liste">
            {liste.map((u) => (
              <li key={u.id} className="c-satir">
                <div className="c-satir-govde">
                  <span className="t-kesik">{u.ad === '' ? u.id : u.ad}</span>
                  <span className="t-meta">
                    {u.panel} · {u.durum}
                  </span>
                </div>
                <DurumRozeti ton={SAGLIK[u.saglik].ton} etiket={SAGLIK[u.saglik].etiket} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
