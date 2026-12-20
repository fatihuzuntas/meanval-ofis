// MCP envanteri ve hijyen uyarıları.
import type { HijyenRaporu, HijyenUyarisi } from '@ofis/contracts';
import { Ikon } from '../../tasarim/Ikon.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import type { Ton } from '../../tasarim/ton.js';
import { Gozlem } from './Gozlem.js';
import { HIJYEN } from './ortamDurumu.js';

const HATA_TURLERI: ReadonlySet<HijyenUyarisi['tur']> = new Set(['duz_metin_sir', 'izlenen_env', 'izlenen_dokum']);
const tonu = (u: HijyenUyarisi): Ton => (HATA_TURLERI.has(u.tur) ? 'hata' : 'uyari');

/** `aramaAcik`: hijyen süzülmüş gelir; eşleşmeyen (boş) bölüm gizlenir. */
export function Envanter({ hijyen, kayitModu, aramaAcik = false }: { hijyen: HijyenRaporu; kayitModu: boolean; aramaAcik?: boolean }) {
  const taranmadi = hijyen.observedAt === null;
  const mcpGoster = !aramaAcik || (!taranmadi && hijyen.mcp.length > 0);
  const uyariGoster = !aramaAcik || (!taranmadi && hijyen.uyarilar.length > 0);
  const uyarilar = hijyen.uyarilar
    .map((u, i) => ({ u, i }))
    .sort((a, b) => Number(tonu(a.u) !== 'hata') - Number(tonu(b.u) !== 'hata') || a.i - b.i);
  return (
    <>
      {mcpGoster && <section className="t-kart" aria-label="MCP envanteri">
        <div className="t-kart-ust"><Ikon ad="fis" /><h3 className="t-kart-baslik">MCP envanteri</h3></div>
        <Gozlem veri={hijyen} />
        {taranmadi ? <p className="ipucu">Henüz taranmadı.</p>
          : hijyen.mcp.length === 0 ? <p className="ipucu">MCP kaydı yok.</p> : <ul className="t-cipler">{hijyen.mcp.map((m, i) => (
            <li key={i} className="t-cip" data-saglayici={m.saglayici}>{m.saglayici} · {m.ad} · {m.tur}</li>
          ))}</ul>}
      </section>}
      {uyariGoster && <section className="t-kart" aria-label="Hijyen uyarıları">
        <div className="t-kart-ust"><Ikon ad="kalkan" /><h3 className="t-kart-baslik">Hijyen uyarıları</h3></div>
        <Gozlem veri={hijyen} />
        {taranmadi ? <p className="ipucu">Henüz taranmadı.</p>
          : uyarilar.length === 0 ? <p className="ipucu">Uyarı kaydı yok.</p> : <ul className="t-izgara">{uyarilar.map(({ u, i }) => (
            <li key={i} className="t-kart" data-ton={tonu(u)}>
              <div className="t-kart-ust">
                <strong>{HIJYEN[u.tur]}</strong>
                <DurumRozeti ton={tonu(u)} etiket={tonu(u) === 'hata' ? 'Önemli' : 'Dikkat'} kucuk />
              </div>
              {(u.projeId !== null || u.hesapId !== null) && (
                <div className="t-meta">{[u.projeId, u.hesapId].filter((x) => x !== null).join(' · ')}</div>
              )}
              {!kayitModu && u.yol !== null && <div className="t-kesik"><code>{u.yol}{u.satir === null ? '' : `:${u.satir}`}</code></div>}
              <div>{u.oneri}</div>
            </li>
          ))}</ul>}
      </section>}
    </>
  );
}
