import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { HesapEtiketDuzenleParamsSemasi } from '@ofis/contracts';

/** Satır içi etiket formu; açılınca odak input'ta, Escape = vazgeç. */
export function EtiketDuzenleyici({ gorunenAd, etiket, mesgul, onKaydet, onVazgec }: {
  gorunenAd: string;
  etiket: string | null;
  mesgul: boolean;
  onKaydet: (etiket: string) => void;
  onVazgec: () => void;
}) {
  const alan = useId();
  const ipucu = useId();
  const girdi = useRef<HTMLInputElement>(null);
  const [yerelHata, setYerelHata] = useState('');
  useEffect(() => girdi.current?.focus(), []);

  function gonder(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const deger = new FormData(e.currentTarget).get('etiket');
    const p = HesapEtiketDuzenleParamsSemasi.safeParse({ hesapId: 'x', etiket: typeof deger === 'string' ? deger : '' });
    if (!p.success) return setYerelHata('Etiket tek satır ve en çok 80 karakter olmalı.');
    setYerelHata('');
    onKaydet(p.data.etiket);
  }

  function tus(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === 'Escape') onVazgec();
  }

  return (
    <form className="satir-dugmeler" aria-label={`Etiket düzenle: ${gorunenAd}`} onSubmit={gonder} onKeyDown={tus}>
      <label htmlFor={alan}>Yeni etiket</label>
      <input ref={girdi} id={alan} name="etiket" defaultValue={etiket ?? ''} maxLength={80} aria-describedby={ipucu} />
      <button type="submit" disabled={mesgul}>Kaydet</button>
      <button type="button" className="ikincil" disabled={mesgul} onClick={onVazgec}>Vazgeç</button>
      <p id={ipucu} className="ipucu">Boş bırakırsan etiket kaldırılır. Etiket ofis.yaml’a yazılır; kayıt modunda gösterilmez.</p>
      {yerelHata !== '' && <p role="alert" className="hata">{yerelHata}</p>}
    </form>
  );
}
