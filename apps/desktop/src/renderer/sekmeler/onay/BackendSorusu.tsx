// Bakım kartında tarife bilgisi: backend bilinmiyorsa "Backend var mı?" sorusu (100 $ / 200 $ gibi tarife
// tutarlarıyla), panel bağından gelen bilgi notu ve satır/tarife para birimi uyumsuzluğu. Cevap yalnız yerelde
// (`musteri.yerelKaydet`) saklanır; host bakım kartlarını yeniden kurar.
import { useState } from 'react';
import { MusteriYerelSonucuSemasi, type BakimTarifeBilgisi } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { paraMetni } from '../../ortak/bicim.js';

export function BackendSorusu({ musteriId, tarife: t, satirPara }: { musteriId: string | null; tarife: BakimTarifeBilgisi; satirPara: string }) {
  const { istemci } = useOfis();
  const [mesgul, setMesgul] = useState(false); const [hata, setHata] = useState('');
  async function kaydet(backend: 'var' | 'yok') {
    if (musteriId === null) return;
    setMesgul(true); setHata('');
    const s = await istemci.cagir('musteri.yerelKaydet', { musteriId, backend }, MusteriYerelSonucuSemasi); setMesgul(false);
    if (s !== null && !s.ok) setHata(hataMetni(s));
  }
  const yok = paraMetni(t.backendsizKurus, t.paraBirimi);
  const var_ = paraMetni(t.backendliKurus, t.paraBirimi);
  return <div className="oneri-tarife">
    {t.backend === 'bilinmiyor' && musteriId !== null && <p>Backend var mı? <button type="button" disabled={mesgul} onClick={() => void kaydet('yok')}>Yok: {yok}</button> <button type="button" disabled={mesgul} onClick={() => void kaydet('var')}>Var: {var_}</button></p>}
    {t.backend !== 'bilinmiyor' && <p className="t-meta">Tarife: backend {t.backend === 'var' ? `var (${var_})` : `yok (${yok})`}{t.backendKaynagi === 'bag' && ' · panel bağından'}</p>}
    {!t.uyumlu && <p role="status">Satır {satirPara === 'TRY' ? 'TL' : satirPara}, tarife {t.paraBirimi}: tarife tutarı için satırın para birimini ve tutarını "Bakım satırını düzelt" ile değiştir.</p>}
    {hata && <p role="alert">{hata}</p>}
  </div>;
}
