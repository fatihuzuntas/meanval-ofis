// Zorunlu uygulama kilidi kurulumu: eşlemeden sonra kilit kurulmadan ana ekrana geçilmez.
import { useEffect, useId, useState, type FormEvent, type ReactElement } from 'react';
import type { CepDepo } from '../cekirdek/depo.js';
import { acilisYaz, pinGecerliMi, pinKur, webauthnKur, type WebAuthnOrtami } from '../cekirdek/kilit.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { Serit } from '../bilesenler/Rozet.js';

export function KilitKur(p: { depo: CepDepo; webauthn: WebAuthnOrtami; onKuruldu: () => void }): ReactElement {
  const kimlik = useId();
  const { depo, webauthn, onKuruldu } = p;
  const [platform, setPlatform] = useState(false);
  const [pin, setPin] = useState('');
  const [tekrar, setTekrar] = useState('');
  const [mesaj, setMesaj] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);

  useEffect(() => {
    let bagli = true;
    void webauthn.platformVarMi().then((v) => {
      if (bagli) setPlatform(v);
    });
    return () => {
      bagli = false;
    };
  }, [webauthn]);

  async function parmakIzi(): Promise<void> {
    setMesgul(true);
    try {
      if (await webauthnKur(depo, webauthn)) {
        await acilisYaz(depo, Date.now());
        onKuruldu();
        return;
      }
      setMesaj('Parmak izi kurulamadı. PIN kullan.');
    } catch {
      setMesaj('Kurulum iptal edildi. Yeniden dene ya da PIN kullan.');
    }
    setMesgul(false);
  }

  async function pinKaydet(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!pinGecerliMi(pin) || mesgul) return;
    if (pin !== tekrar) {
      setMesaj('PIN’ler aynı değil.');
      return;
    }
    setMesgul(true);
    await pinKur(depo, pin);
    await acilisYaz(depo, Date.now());
    onKuruldu();
  }

  const yalnizRakam = (v: string) => v.replace(/[^0-9]/g, '');
  return (
    <main className="c-ana c-ekran c-kilit">
      <div className="c-esleme-ust">
        <span className="c-marka c-marka-buyuk" aria-hidden="true" />
        <h1 className="c-ekran-baslik">Uygulama kilidini kur</h1>
      </div>
      <Serit ton="uyari" ikon="kalkan">
        Telefonun kilidi açıkken bile Bugün verisini ve Mac’e iş vermeyi korumak için kilit zorunlu.
      </Serit>
      {platform ? (
        <button type="button" className="c-dugme c-dugme-ana c-dugme-genis" disabled={mesgul} onClick={() => void parmakIzi()}>
          <Ikon ad="kalkan" /> Parmak izi / ekran kilidi kullan
        </button>
      ) : null}
      <form className="c-form" onSubmit={(e) => void pinKaydet(e)}>
        <label htmlFor={`${kimlik}-pin`}>Yeni uygulama PIN’i (4 hane)</label>
        <input
          id={`${kimlik}-pin`}
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          maxLength={4}
          value={pin}
          onChange={(e) => setPin(yalnizRakam(e.target.value))}
        />
        <label htmlFor={`${kimlik}-tekrar`}>PIN’i yeniden gir</label>
        <input
          id={`${kimlik}-tekrar`}
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          maxLength={4}
          value={tekrar}
          onChange={(e) => setTekrar(yalnizRakam(e.target.value))}
        />
        <button type="submit" className="c-dugme c-dugme-genis" disabled={!pinGecerliMi(pin) || tekrar.length < 4 || mesgul}>
          <Ikon ad="kilit" /> PIN’i kur
        </button>
      </form>
      {mesaj === null ? null : (
        <Serit ton="hata" rol="alert">
          {mesaj}
        </Serit>
      )}
    </main>
  );
}
