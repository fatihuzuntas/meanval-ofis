// Showcase (CRM) okuma/yazma anahtarı durumu. Form yok: anahtar terminal komutuyla yazılır;
// adres, kaynak adı ve sır adı gösterilmez.
import type { BaglantiDurumSonucu } from '@ofis/contracts';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { HAL_ETIKETI, HAL_TONU, HEDEF, type BaglantiHali } from './baglantiDurumu.js';
import { ANAHTAR, SHOWCASE_ANAHTAR_OKUNAMADI, SHOWCASE_KAPALI, SHOWCASE_KOMUT, SHOWCASE_OKUNAMADI } from './metinler.js';

type Showcase = BaglantiDurumSonucu['showcase'];

function KartUst({ hal, etiket }: { hal: BaglantiHali; etiket?: string }) {
  return (
    <div className="t-kart-ust">
      <h4 className="t-kart-baslik">Showcase</h4>
      <DurumRozeti ton={HAL_TONU[hal]} etiket={etiket ?? HAL_ETIKETI[hal]} />
    </div>
  );
}

function Anahtar({ ad, durum }: { ad: string; durum: 'var' | 'yok' | 'okunamadi' }) {
  return (
    <p>
      <strong>{ad}:</strong>{' '}
      <DurumRozeti ton={durum === 'var' ? 'iyi' : durum === 'yok' ? 'uyari' : 'hata'} etiket={durum === 'okunamadi' ? SHOWCASE_ANAHTAR_OKUNAMADI : ANAHTAR[durum]} kucuk />
    </p>
  );
}

export function ShowcaseKarti({ durum }: { durum: Showcase }) {
  if (durum === undefined) {
    return (
      <section className="t-kart" aria-label="Showcase">
        <KartUst hal="bilinmiyor" />
        <p className="t-meta">{SHOWCASE_OKUNAMADI}</p>
      </section>
    );
  }
  if (durum.hedef === 'yok') {
    return (
      <section className="t-kart" aria-label="Showcase" data-ton="durgun">
        <KartUst hal="kapali" />
        <p className="t-meta">{SHOWCASE_KAPALI}</p>
      </section>
    );
  }
  const eksikler = (['okuma', 'yazma', 'defter'] as const).filter((t) => durum[t] === 'yok');
  const hal: BaglantiHali = durum.okuma === 'var' ? 'bagli' : durum.okuma === 'okunamadi' ? 'hatali' : 'eksik';
  return (
    <section className="t-kart" aria-label="Showcase" data-ton={HAL_TONU[hal]}>
      <KartUst hal={hal} />
      <div id={HEDEF.showcase}>
        <Anahtar ad="Okuma anahtarı" durum={durum.okuma} />
        <Anahtar ad="Yazma anahtarı" durum={durum.yazma} />
        {durum.defter !== undefined && <Anahtar ad="Defter anahtarı" durum={durum.defter} />}
      </div>
      {eksikler.map((t) => (
        <p key={t} className="t-meta">Terminalde: <code>{SHOWCASE_KOMUT} {t}{durum.gelistirme === true ? ' --gelistirme' : ''}</code></p>
      ))}
    </section>
  );
}
