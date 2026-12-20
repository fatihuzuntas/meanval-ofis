import { useId, useRef, useState, type FormEvent } from 'react';
import { BaglantiTamamSonucuSemasi, GOOGLE_ISTEMCI_ID_DESENI, GOOGLE_ISTEMCI_SIR_DESENI } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { SilDugmesi, SonucSatiri } from './CoolifyKarti.js';
import { formSonucu, type FormSonucu } from './metinler.js';

export function GoogleIstemciFormu({ durum, yenile }: { durum: 'var' | 'yok'; yenile(): void }) {
  const { istemci } = useOfis();
  const id = useId();
  const gizliId = useId();
  const kilit = useRef(false);
  const [mesgul, setMesgul] = useState(false);
  const [sonuc, setSonuc] = useState<FormSonucu>(null);
  async function gonder(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const kimlik = form.elements.namedItem('id');
    const gizli = form.elements.namedItem('sir');
    const idDegeri = kimlik instanceof HTMLInputElement ? kimlik.value.trim() : '';
    const sir = gizli instanceof HTMLInputElement ? gizli.value.trim() : '';
    form.reset();
    if (kilit.current) return;
    if (!GOOGLE_ISTEMCI_ID_DESENI.test(idDegeri) || !GOOGLE_ISTEMCI_SIR_DESENI.test(sir)) {
      setSonuc({ ok: false, metin: 'Google istemci bilgileri geçersiz.' });
      return;
    }
    kilit.current = true;
    setMesgul(true);
    try {
      const s = formSonucu(await istemci.cagir('baglanti.googleIstemciYaz', { id: idDegeri, sir }, BaglantiTamamSonucuSemasi),
        () => 'Google istemcisi kaydedildi.');
      setSonuc(s);
      if (s?.ok === true) yenile();
    } finally { kilit.current = false; setMesgul(false); }
  }
  return (
    <div>
      <p>Google istemcisi: {durum === 'var' ? 'Kayıtlı' : 'Yok'}</p>
      <form onSubmit={(e) => void gonder(e)}>
        <label htmlFor={id}>Google istemci kimliği</label>
        <input id={id} name="id" autoComplete="off" spellCheck={false} disabled={mesgul} />
        <label htmlFor={gizliId}>Google istemci gizlisi</label>
        <input id={gizliId} name="sir" type="password" autoComplete="off" spellCheck={false} disabled={mesgul} />
        <button type="submit" disabled={mesgul}>Google istemcisini kaydet</button>
        <SonucSatiri sonuc={sonuc} />
      </form>
      {durum === 'var' && <SilDugmesi etiket="Google istemcisi" hedef={{ tur: 'google.istemci' }} bitti={yenile} />}
    </div>
  );
}
