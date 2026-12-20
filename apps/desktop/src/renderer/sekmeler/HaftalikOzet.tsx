// Haftalık değerlendirme kartı (salt-okunur). Hata, eski host, yükleme ve kayıt modunda hiç çizilmez.
// `tazele` her değiştiğinde (rutin kararı, tetik, Yenile) özet yeniden sorulur.
import { HaftalikOzetSonucuSemasi, type HaftalikProje } from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import './suan.css';

/** Milisaniyeyi "2 sa 5 dk" / "3 dk" / "12 sn" biçimine çevirir. */
function sureYaz(ms: number): string {
  const sn = Math.round(ms / 1000);
  if (sn < 60) return `${sn} sn`;
  const dk = Math.round(sn / 60);
  if (dk < 60) return `${dk} dk`;
  return dk % 60 === 0 ? `${Math.floor(dk / 60)} sa` : `${Math.floor(dk / 60)} sa ${dk % 60} dk`;
}

/** Proje satırının maliyet/token eki; alanları taşımayan eski satır için boş döner. */
function projeOlcum(p: HaftalikProje): string {
  let ek = '';
  if (p.maliyetUsd !== undefined) {
    const eksik = p.maliyetiBilinmeyenKosu ?? 0;
    ek += ` · ${p.maliyetUsd === null ? 'maliyet bilinmiyor' : `$${p.maliyetUsd.toFixed(2)}`}`;
    if (p.maliyetUsd !== null && eksik > 0) ek += ` (${eksik} koşu eksik)`;
  }
  if (p.token !== undefined) {
    const eksik = p.tokeniBilinmeyenKosu ?? 0;
    ek += ` · ${p.token === null ? 'token bilinmiyor' : `${p.token.giris} giriş ${p.token.cikis} çıkış`}`;
    if (p.token !== null && eksik > 0) ek += ` (${eksik} koşu eksik)`;
  }
  return ek;
}

export function HaftalikOzet({ tazele = 0 }: { tazele?: number }) {
  const { istemci } = useOfis();
  const ozet = useVeri(() => istemci.cagir('ozet.haftalik', {}, HaftalikOzetSonucuSemasi), `haftalik-ozet:${tazele}`);
  const v = ozet.veri;
  if (ozet.hata !== null || v === null || v.gizli) return null;
  const rutin = v.rutinler.reduce(
    (t, r) => ({ calisti: t.calisti + r.calisti, atlandi: t.atlandi + r.atlandi, bekliyor: t.bekliyor + r.bekliyor }),
    { calisti: 0, atlandi: 0, bekliyor: 0 },
  );
  const maliyet = v.maliyetUsd === null ? 'bilinmiyor' : `$${v.maliyetUsd.toFixed(2)}`;
  return (
    <section className="kart ozet-karti" aria-label="Haftalık değerlendirme">
      <h3>Son 7 gün</h3>
      <p>Görev: {v.gorevler.biten} bitti · {v.gorevler.hata} hata · {v.gorevler.iptal} iptal</p>
      <p>Rutin: {rutin.calisti} çalıştı · {rutin.atlandi} atlandı · {rutin.bekliyor} karar bekliyor</p>
      {v.rutinler.length > 0 && (
        <details>
          <summary>Rutin dökümü</summary>
          <ul>
            {v.rutinler.map((r) => (
              <li key={r.rutinId}>{r.rutinId}: {r.calisti} çalıştı · {r.atlandi} atlandı · {r.bekliyor} karar bekliyor</li>
            ))}
          </ul>
        </details>
      )}
      {(v.projeler?.length ?? 0) > 0 && (
        <details>
          <summary>Toplam koşu süresi</summary>
          <ul>
            {v.projeler?.map((p) => (
              <li key={p.projeId}>{p.projeId}: {sureYaz(p.sureMs)} · {p.kosu} koşu{projeOlcum(p)}</li>
            ))}
          </ul>
        </details>
      )}
      <p>Çıktı: {v.artefakt} artefakt</p>
      <p>
        Maliyet: {maliyet}
        {v.maliyetiBilinmeyenKosu > 0 && <> · {v.maliyetiBilinmeyenKosu} koşunun maliyeti bilinmiyor</>}
      </p>
      <p>
        Token: {v.token === null ? 'bilinmiyor' : `${v.token.giris} giriş · ${v.token.cikis} çıkış`}
        {v.tokeniBilinmeyenKosu > 0 && <> · {v.tokeniBilinmeyenKosu} koşunun token kullanımı bilinmiyor</>}
      </p>
      {v.bayraklar.map((b) => (
        <p key={b.rutinId} className="ipucu">{b.rutinId}: art arda {b.adet} kez atlandı</p>
      ))}
    </section>
  );
}
