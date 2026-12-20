// "Sistem ne kadar hazır" özeti: ilerleme çubuğu ve sıradaki adım düğmeleri.
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { HAL_ETIKETI, HAL_TONU, hazirlikOrani, siradakiAdimlar, type HazirlikAdimi, type HazirlikKalemi } from './baglantiDurumu.js';
import { HAZIRLIK_BASLIK, SIRADAKI_ADIMLAR, SISTEM_HAZIR } from './metinler.js';

/** Hedef öğeyi bulur, kapalı details'i açar, kaydırır ve ilk alana odaklar. */
export function adimaGit(adim: HazirlikAdimi): void {
  if (adim.sekme === 'kisisel') document.getElementById('sekme-kisisel')?.click();
  if (adim.hedefId === undefined) return;
  const hedef = document.getElementById(adim.hedefId);
  if (hedef === null) return;
  const acilir = hedef.closest('details');
  if (acilir !== null) acilir.open = true;
  if (hedef instanceof HTMLDetailsElement) hedef.open = true;
  const icerdeki = hedef.querySelector('details'); // formu hedefin içinde saklayan kapalı bölüm
  if (icerdeki !== null) icerdeki.open = true;
  hedef.scrollIntoView?.({ block: 'center' });
  hedef.querySelector<HTMLElement>('input, button')?.focus();
}

export function HazirlikOzeti({ kalemler }: { kalemler: readonly HazirlikKalemi[] }) {
  const { hazir, toplam } = hazirlikOrani(kalemler);
  const adimlar = siradakiAdimlar(kalemler);
  const tamam = toplam > 0 && hazir === toplam;
  return (
    <section aria-label={HAZIRLIK_BASLIK} className="t-kart">
      <div className="t-kart-ust">
        <h3 className="t-kart-baslik">{HAZIRLIK_BASLIK}</h3>
        {tamam && <DurumRozeti ton="iyi" etiket={SISTEM_HAZIR} />}
      </div>
      <div className="t-ilerleme">
        <progress value={hazir} max={Math.max(toplam, 1)} aria-label="Hazır bağlantılar" />
        <span>{hazir} / {toplam} bağlantı hazır</span>
      </div>
      {adimlar.length > 0 && (
        <>
          <h4 className="t-meta">{SIRADAKI_ADIMLAR}</h4>
          <ul className="t-adimlar">
            {adimlar.map((k) => (
              <li key={k.id} className="t-adim" data-ton={HAL_TONU[k.hal]}>
                <div className="t-adim-ust">
                  <DurumRozeti ton={HAL_TONU[k.hal]} etiket={HAL_ETIKETI[k.hal]} kucuk />
                  <span className="t-adim-baslik t-kesik">{k.ad}</span>
                  {k.adim !== null && (
                    <button type="button" className="ikincil kucuk" aria-label={`${k.adim.metin}: ${k.ad}`}
                      onClick={() => k.adim !== null && adimaGit(k.adim)}>{k.adim.metin}</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
