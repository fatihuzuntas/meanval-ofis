// Telefon PIN’i kartı: Telegram kapalıyken PIN yine Meanval Cep ile paylaşıldığı için ayrı gösterilir.
import type { BaglantiDurumSonucu } from '@ofis/contracts';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { HAL_ETIKETI, HAL_TONU, HEDEF, type BaglantiHali } from './baglantiDurumu.js';
import { SilDugmesi } from './CoolifyKarti.js';
import { PIN } from './metinler.js';
import { PinFormu } from './TelegramKarti.js';

const ACIKLAMA = 'Telefonda onay ve oturum için kullanılır; 5 yanlış denemede 15 dakika kilitlenir.';

export function PinKarti({ durum, yenile }: { durum: BaglantiDurumSonucu['telegram']; yenile(): void }) {
  const hal: BaglantiHali = durum.pin === 'var' ? 'bagli' : 'eksik';
  return (
    <section className="t-kart" aria-label="Telefon PIN’i" data-ton={HAL_TONU[hal]}>
      <div className="t-kart-ust">
        <h4 className="t-kart-baslik">Telefon PIN’i</h4>
        <DurumRozeti ton={HAL_TONU[hal]} etiket={HAL_ETIKETI[hal]} />
      </div>
      <ol className="t-adimlar">
        <li id={HEDEF.pin} className="t-adim" data-ton={HAL_TONU[hal]}>
          <p className="t-adim-govde">{PIN[durum.pin]}</p>
          <details className="t-acilir" open={durum.pin !== 'var'}>
            <summary>{durum.pin === 'var' ? 'Değiştir' : 'PIN belirle'}</summary>
            <PinFormu yenile={yenile} aciklama={ACIKLAMA} />
            {durum.pin === 'var' && <SilDugmesi etiket="PIN" hedef={{ tur: 'telegram.pin' }} bitti={yenile} />}
          </details>
        </li>
      </ol>
    </section>
  );
}
