import { useState } from 'react';
import { FIYAT_KALEMLERI, FiyatDurumSonucuSemasi, FiyatKararlarSonucuSemasi } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { paraMetni } from '../../ortak/bicim.js';
import { Kalibrasyon } from './Kalibrasyon.js';
import { yuzdeMetni } from './kalibrasyonFormu.js';

export function Tarife({ aktif }: { aktif: boolean }) {
  const { istemci, kayitModu } = useOfis(); const [duzenle, setDuzenle] = useState(false);
  const durum = useVeri(() => istemci.cagir('fiyat.durum', {}, FiyatDurumSonucuSemasi), 'fiyat-durum', aktif && !kayitModu);
  const karar = useVeri(() => istemci.cagir('fiyat.kararlar', {}, FiyatKararlarSonucuSemasi), 'fiyat-kararlar', aktif && !kayitModu);
  if (kayitModu || durum.veri?.gizli) return <p role="status">Kayıt modunda gizli</p>;
  if (duzenle) return <Kalibrasyon tamam={() => { setDuzenle(false); durum.yenile(); karar.yenile(); }} />;
  if (durum.hata) return <p role="alert">{durum.hata}</p>;
  if (!durum.veri) return <p>Yükleniyor…</p>;
  const k = durum.veri.katalog;
  if (!k) return <section><h3>Tarife</h3><p>Henüz etkin katalog yok.</p><button type="button" onClick={() => setDuzenle(true)}>Kalibrasyonu başlat</button></section>;
  const b = k.siteBantlari; const t = k.bakimTarifesi;
  return <section><h3>Tarife · sürüm {k.surum}</h3><p>Saatlik {paraMetni(k.saatlikKurus, k.paraBirimi)} · Asgari {k.asgariEkIsKurus === null ? 'yok' : paraMetni(k.asgariEkIsKurus, k.paraBirimi)} · Basamak {paraMetni(k.yuvarlamaKurus, k.paraBirimi)} · {k.yuvarlamaYonu}</p>
    <p>Yeni site: backend yok {paraMetni(b.backendsiz.altKurus, k.paraBirimi)} – {paraMetni(b.backendsiz.ustKurus, k.paraBirimi)} · backend var {paraMetni(b.backendli.altKurus, k.paraBirimi)} – {paraMetni(b.backendli.ustKurus, k.paraBirimi)}</p>
    <p>Yıllık bakım: {t === null ? 'tarife yok' : `backend yok ${paraMetni(t.backendsizKurus, t.paraBirimi)} · backend var ${paraMetni(t.backendliKurus, t.paraBirimi)}`} · KDV: {k.kdvOraniBp === null ? 'gösterilmez' : `%${yuzdeMetni(k.kdvOraniBp)}`} · Tutarlar KDV hariç</p>
    <p>Yıl çarpanları: {Object.entries(k.yilCarpanlari).map(([y, c]) => `${y}: ${c} bp`).join(', ') || '—'}</p><button type="button" onClick={() => setDuzenle(true)}>Kalibrasyonu düzenle</button>
    <h4>Katalog hücreleri</h4><div className="tablo-kaydirma" role="region" aria-label="Katalog hücreleri" tabIndex={0}><table><thead><tr><th>Kalem</th><th>Karmaşıklık</th><th>Birim</th><th>Kaynak</th></tr></thead><tbody>{k.hucreler.map((h) => <tr key={`${h.kalem}-${h.karmasiklik}`}><td>{FIYAT_KALEMLERI[h.kalem].etiket}</td><td>{h.karmasiklik}</td><td>{h.birimKurus === null ? '—' : paraMetni(h.birimKurus, k.paraBirimi)}</td><td><DurumRozeti ton="durgun" etiket={h.kaynak} kucuk /></td></tr>)}</tbody></table></div>
    <h4>Kararlar</h4>{karar.hata && <p role="alert">{karar.hata}</p>}<ul>{karar.veri?.kararlar.map((d) => <li key={d.ref}>Önerilen {paraMetni(d.onerilenKurus, d.paraBirimi)} · Onaylanan {d.onaylananKurus === null ? '—' : paraMetni(d.onaylananKurus, d.paraBirimi)} · Sapma {d.onaylananKurus === null ? '—' : paraMetni(d.onaylananKurus - d.onerilenKurus, d.paraBirimi)} · {d.musteriSonucu ?? 'Sonuç bekleniyor'}</li>)}</ul></section>;
}
