// Mac PIN oturumu: yüksek etkili eylemler (onay kararı, ÇALIŞTIR) öncesi `oturum.ac`; PIN yalnız E2E zarfta gider.
import { useId, useState, type FormEvent, type ReactElement } from 'react';
import type { CepAnlik } from '../cekirdek/durum.js';
import { useAnlik, useIstemci, useSimdi } from './CepBaglami.js';
import { Ikon } from './Ikon.js';
import { DurumRozeti, kodMetni, saatMetni, Serit } from './Rozet.js';

export function oturumAcikMi(a: Pick<CepAnlik, 'oturum'>, simdi: number): boolean {
  const o = a.oturum;
  return o !== null && o.durum === 'acik' && (o.bitis === null || o.bitis > simdi);
}

export function PinOturumu(): ReactElement {
  const a = useAnlik();
  const simdi = useSimdi(10_000);
  const istemci = useIstemci();
  const kimlik = useId();
  const [pin, setPin] = useState('');
  const [islemId, setIslemId] = useState<string | null>(null);
  const kayit = islemId === null ? undefined : a.islemler[islemId];
  const acik = oturumAcikMi(a, simdi);

  if (acik) {
    const bitis = a.oturum?.bitis ?? null;
    return (
      <div className="c-oturum">
        <DurumRozeti ton="iyi" ikon="kilit" etiket={bitis === null ? 'Mac oturumu açık' : `Mac oturumu açık · ${saatMetni(bitis)}’e kadar`} />
        <button type="button" className="c-dugme" onClick={() => void istemci.oturumKapat()}>
          Oturumu kapat
        </button>
      </div>
    );
  }

  function gonder(e: FormEvent): void {
    e.preventDefault();
    if (!/^[0-9]{4,12}$/.test(pin)) return;
    void istemci.oturumAc(pin).then((id) => {
      setIslemId(id);
      setPin('');
    });
  }

  const kilitli = a.oturum?.durum === 'kilitli';
  return (
    <form className="c-form c-oturum-form" onSubmit={gonder}>
      <Serit ton="uyari" ikon="kilit">
        {kilitli ? 'Mac oturumu çok fazla yanlış PIN nedeniyle kilitli.' : 'Bu işlem için Mac PIN’iyle oturum aç.'}
        {a.oturum?.kalanDeneme === undefined ? null : ` Kalan deneme: ${a.oturum.kalanDeneme}.`}
      </Serit>
      <label htmlFor={`${kimlik}-pin`}>Mac PIN’i</label>
      <div className="c-satir-form">
        <input
          id={`${kimlik}-pin`}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9]{4,12}"
          minLength={4}
          maxLength={12}
          value={pin}
          disabled={kilitli}
          onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, ''))}
        />
        <button type="submit" className="c-dugme c-dugme-ana" disabled={kilitli || pin.length < 4}>
          <Ikon ad="anahtar" /> Oturum aç
        </button>
      </div>
      {kayit === undefined ? null : kayit.durum === 'gonderiliyor' || kayit.durum === 'rolede' ? (
        <p className="t-meta">PIN şifreli gönderildi; Mac yanıtı bekleniyor…</p>
      ) : kayit.durum === 'ret' ? (
        <p className="t-meta" role="alert">
          {kodMetni(kayit.kod)}
        </p>
      ) : null}
    </form>
  );
}
