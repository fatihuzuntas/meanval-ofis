// Üstte özet sayaç şeridi + okunamayan/incelenmeyen panel uyarısı.
import type { CoolifyPaneli } from '@ofis/contracts';
import { Ikon } from '../../tasarim/Ikon.js';
import { SayacSeridi } from '../../tasarim/Rozet.js';
import { ortamOzeti } from './ortamDurumu.js';

export function OrtamOzeti({ paneller }: { paneller: readonly CoolifyPaneli[] }) {
  const o = ortamOzeti(paneller);
  const notlar = [
    o.okunamayanPanel > 0 ? `${o.okunamayanPanel} panel okunamadı` : null,
    o.eskiPanel > 0 ? `${o.eskiPanel} panelin verisi eski (son gözlem)` : null,
    o.incelenmeyenPanel > 0 ? `${o.incelenmeyenPanel} panel incelenmedi` : null,
  ].filter((n) => n !== null);
  return (
    <>
      <SayacSeridi etiket="Ortam özeti" kalemler={[
        { ton: 'hata', sayi: o.hata, etiket: 'Sorunlu' },
        { ton: 'uyari', sayi: o.uyari, etiket: 'Dikkat' },
        { ton: 'surec', sayi: o.surec, etiket: 'Dağıtılıyor' },
        { ton: 'iyi', sayi: o.iyi, etiket: 'Çalışıyor' },
        { ton: 'durgun', sayi: o.durgun, etiket: 'Durdu' },
        { ton: 'bilinmiyor', sayi: o.bilinmiyor, etiket: 'Bilinmiyor' },
      ]} />
      {notlar.length > 0 && <p className="t-serit" data-ton="uyari"><Ikon ad="ucgen" />{notlar.join(' · ')}</p>}
    </>
  );
}
