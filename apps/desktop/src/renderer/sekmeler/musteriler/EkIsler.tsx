import { FiyatKararlarSonucuSemasi } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { paraMetni } from '../../ortak/bicim.js';
export function EkIsler({ musteriId, aktif }: { musteriId: string; aktif: boolean }) {
  const { istemci, kayitModu } = useOfis();
  const { veri, hata } = useVeri(() => istemci.cagir('fiyat.kararlar', { musteriId }, FiyatKararlarSonucuSemasi), `ekis-karar-${musteriId}`, aktif && !kayitModu, musteriId);
  if (kayitModu || veri?.gizli) return <p role="status">Kayıt modunda gizli</p>;
  return <section aria-label="Ek işler"><h3>Ek işler</h3>{hata && <p role="alert">{hata}</p>}{veri && (veri.kararlar.length === 0 ? <p>Ek iş kararı yok.</p> : <ul>{veri.kararlar.map((k) => <li key={k.ref}>Önerilen {paraMetni(k.onerilenKurus, k.paraBirimi)} · Onaylanan {k.onaylananKurus === null ? '—' : paraMetni(k.onaylananKurus, k.paraBirimi)} · {k.durum} · {k.musteriSonucu ?? 'Sonuç bekleniyor'}</li>)}</ul>)}</section>;
}
