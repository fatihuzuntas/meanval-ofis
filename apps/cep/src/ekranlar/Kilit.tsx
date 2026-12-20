// Kilit ekranı: WebAuthn (parmak izi/ekran kilidi) ya da uygulama PIN'i. Yerel arayüz kapısıdır.
import { useEffect, useId, useRef, useState, type FormEvent, type ReactElement } from 'react';
import type { CepDepo, KilitAyari } from '../cekirdek/depo.js';
import { acilisYaz, pinDogrula, PIN_UZUNLUK, webauthnDogrula, type WebAuthnOrtami } from '../cekirdek/kilit.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { saatMetni, Serit } from '../bilesenler/Rozet.js';

const TUSLAR = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const ESKI_PIN_EN_FAZLA = 8;

export function Kilit(p: {
  depo: CepDepo;
  webauthn: WebAuthnOrtami;
  saat: () => number;
  onAcildi: () => void;
  onUnut: () => void;
}): ReactElement {
  const kimlik = useId();
  const girdi = useRef<HTMLInputElement>(null);
  const [ayar, setAyar] = useState<KilitAyari | null>(null);
  const [pin, setPin] = useState('');
  const [mesaj, setMesaj] = useState<string | null>(null);
  const [unutOnay, setUnutOnay] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const [salla, setSalla] = useState(false);
  const { depo, webauthn, onAcildi } = p;
  // Otomatik gönderim yalnız hane sayısı kayıtlıysa; eski kurulumda düğmeyle (yanlış deneme saymasın).
  const otomatikUzunluk = ayar?.pinUzunluk;
  const noktaSayisi = otomatikUzunluk ?? Math.max(PIN_UZUNLUK, pin.length);
  const enFazla = otomatikUzunluk ?? ESKI_PIN_EN_FAZLA;

  useEffect(() => void depo.kilitAl().then(setAyar), [depo]);
  // Fiziksel klavyeli cihazda alan odakta açılır; dokunmatikte sistem klavyesi çıkmasın.
  useEffect(() => {
    if (ayar?.yontem === 'pin' && window.matchMedia?.('(pointer: fine)').matches) girdi.current?.focus();
  }, [ayar]);

  async function parmakIzi(): Promise<void> {
    setMesgul(true);
    const tamam = await webauthnDogrula(depo, webauthn);
    if (tamam) await acilisYaz(depo, p.saat());
    setMesgul(false);
    if (tamam) onAcildi();
    else setMesaj('Doğrulanamadı. Yeniden dene.');
  }

  async function gonder(deger: string): Promise<void> {
    if (deger.length < PIN_UZUNLUK || mesgul) return;
    setMesgul(true);
    const s = await pinDogrula(depo, deger, p.saat());
    setMesgul(false);
    setPin('');
    if (s.sonuc === 'acik') {
      onAcildi();
      return;
    }
    setSalla(true);
    if (s.sonuc === 'yanlis') setMesaj(`PIN yanlış. Kalan deneme: ${s.kalan}.`);
    else setMesaj(`Çok fazla yanlış deneme. ${saatMetni(s.beklemeBitis)}’e kadar bekle.`);
  }

  function degistir(yeni: string): void {
    if (mesgul) return;
    const temiz = yeni.replace(/[^0-9]/g, '').slice(0, enFazla);
    setPin(temiz);
    setMesaj(null);
    if (otomatikUzunluk !== undefined && temiz.length === otomatikUzunluk) void gonder(temiz);
  }

  function formGonder(e: FormEvent): void {
    e.preventDefault();
    void gonder(pin);
  }

  return (
    <main className="c-kilit-ekran">
      <div className="c-esleme-ust">
        <span className="c-marka c-marka-buyuk" aria-hidden="true" />
        <h1 className="c-ekran-baslik">Meanval kilitli</h1>
      </div>
      {ayar?.yontem === 'pin' ? (
        <form className="c-kilit-pin" onSubmit={formGonder}>
          <label className="c-kilit-etiket" htmlFor={`${kimlik}-pin`}>
            Uygulama PIN’i
          </label>
          <input
            ref={girdi}
            id={`${kimlik}-pin`}
            className="c-kilit-girdi"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={enFazla}
            value={pin}
            aria-label="Uygulama PIN’i"
            onChange={(e) => degistir(e.target.value)}
          />
          <div
            className="c-pin-noktalar"
            aria-hidden="true"
            data-salla={salla ? '' : undefined}
            onAnimationEnd={() => setSalla(false)}
          >
            {Array.from({ length: noktaSayisi }, (_, i) => (
              <span key={i} className="c-pin-nokta" data-dolu={i < pin.length ? '' : undefined} />
            ))}
          </div>
          <div className="c-tus-takimi" role="group" aria-label="PIN tuş takımı">
            {TUSLAR.map((t) => (
              <button key={t} type="button" className="c-tus" disabled={mesgul} onClick={() => degistir(pin + t)}>
                {t}
              </button>
            ))}
            <span aria-hidden="true" />
            <button type="button" className="c-tus" disabled={mesgul} onClick={() => degistir(pin + '0')}>
              0
            </button>
            <button type="button" className="c-tus c-tus-sil" disabled={mesgul || pin === ''} aria-label="Sil" onClick={() => degistir(pin.slice(0, -1))}>
              <Ikon ad="geri" />
            </button>
          </div>
          {otomatikUzunluk === undefined ? (
            <button type="submit" className="c-dugme c-dugme-ana c-dugme-genis" disabled={pin.length < PIN_UZUNLUK || mesgul}>
              <Ikon ad="kilit" /> Kilidi aç
            </button>
          ) : null}
        </form>
      ) : null}
      {ayar?.yontem === 'webauthn' ? (
        <button type="button" className="c-dugme c-dugme-ana c-dugme-genis" disabled={mesgul} onClick={() => void parmakIzi()}>
          <Ikon ad="kalkan" /> Parmak izi ile aç
        </button>
      ) : null}
      {mesaj === null ? null : (
        <Serit ton="hata" rol="alert">
          {mesaj}
        </Serit>
      )}
      <details className="t-acilir c-kilit-alt">
        <summary>Kilidi açamıyorum</summary>
        <p className="t-meta">Bu cihazı unutup yeniden eşleyebilirsin; yerel veriler silinir.</p>
        {unutOnay ? (
          <button type="button" className="c-dugme c-dugme-tehlike" onClick={p.onUnut}>
            Eminim, bu cihazı unut
          </button>
        ) : (
          <button type="button" className="c-dugme" onClick={() => setUnutOnay(true)}>
            Bu cihazı unut
          </button>
        )}
      </details>
    </main>
  );
}
