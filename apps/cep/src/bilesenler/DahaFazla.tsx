// "Daha fazla": Projeler, Onaylar, Ortamlar, Ayarlar.
import type { ReactElement } from 'react';
import { useAnlik, useGezinme, type EkranAdi } from './CepBaglami.js';
import { Ikon, type IkonAdi } from './Ikon.js';
import { EkranBasligi } from './Kabuk.js';

const OGELER: readonly { ekran: EkranAdi; etiket: string; aciklama: string; ikon: IkonAdi }[] = [
  { ekran: 'projeler', etiket: 'Projeler', aciklama: 'Ara, iş ver, ÇALIŞTIR', ikon: 'klasor' },
  { ekran: 'onaylar', etiket: 'Onaylar', aciklama: 'Kalkan, plan ve uzaktan istekler', ikon: 'kalkan' },
  { ekran: 'ortamlar', etiket: 'Ortamlar', aciklama: 'Coolify sağlık özeti', ikon: 'sunucu' },
  { ekran: 'ayarlar', etiket: 'Ayarlar', aciklama: 'Eşleme, kilit, bildirimler', ikon: 'anahtar' },
];

export function DahaFazla(): ReactElement {
  const { git } = useGezinme();
  const a = useAnlik();
  const onay = a.onaylar?.kartlar.length ?? 0;
  return (
    <div className="c-ekran">
      <EkranBasligi baslik="Daha fazla" />
      <ul className="c-menu">
        {OGELER.map((o) => (
          <li key={o.ekran}>
            <button type="button" className="c-menu-oge" onClick={() => git(o.ekran)}>
              <Ikon ad={o.ikon} boyut={24} />
              <span className="c-menu-metin">
                <strong>{o.etiket}</strong>
                <span className="t-meta">{o.aciklama}</span>
              </span>
              {o.ekran === 'onaylar' && onay > 0 ? <span className="c-sekme-sayi">{onay}</span> : null}
              <Ikon ad="ok" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
