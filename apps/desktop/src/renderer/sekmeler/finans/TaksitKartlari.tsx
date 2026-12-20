// Taksit ve hizmet kartları: müşteri başına t-grup, içinde t-izgara; en acil müşteri üstte.
import type { FinansGorunumu, VadeDilimi } from '@ofis/contracts';
import { kalanGunMetni, paraMetni, tarihMetni } from '../../ortak/bicim.js';
import { alanAdiEki, DilimRozeti } from '../../ortak/vadeGosterim.js';
import { BosDurum } from '../../tasarim/Durum.js';
import { Ikon } from '../../tasarim/Ikon.js';
import { DurumRozeti, DurumNoktasi } from '../../tasarim/Rozet.js';
import { TON_ONCELIGI } from '../../tasarim/ton.js';
import { vurguRef } from '../../tasarim/vurgu.js';
import { dilimEnKotu, DILIM_TONU, tonVurgusu } from './dilimTonu.js';

type Taksit = FinansGorunumu['taksitler'][number];
type Hizmet = FinansGorunumu['hizmetler'][number];

const SONSUZ = Number.MAX_SAFE_INTEGER;

interface Grup<T> { id: string; ad: string; satirlar: T[] }

/** Müşteriye göre gruplar; en kötü ton, sonra en küçük kalan gün önce. */
function musteriGruplari<T extends { musteriId: string; musteriAd: string; dilim: VadeDilimi; kalanGun: number | null }>(
  satirlar: readonly T[],
): Grup<T>[] {
  const harita = new Map<string, Grup<T>>();
  for (const s of satirlar) {
    const g = harita.get(s.musteriId) ?? { id: s.musteriId, ad: s.musteriAd, satirlar: [] };
    g.satirlar.push(s);
    harita.set(s.musteriId, g);
  }
  const en = (g: Grup<T>) => TON_ONCELIGI[dilimEnKotu(g.satirlar.map((s) => s.dilim))];
  const gun = (g: Grup<T>) => Math.min(...g.satirlar.map((s) => s.kalanGun ?? SONSUZ));
  for (const g of harita.values()) g.satirlar.sort((a, b) => (a.kalanGun ?? SONSUZ) - (b.kalanGun ?? SONSUZ));
  return [...harita.values()].sort((a, b) => en(a) - en(b) || gun(a) - gun(b));
}

function Tutar({ kurus, para }: { kurus: number | null; para: Taksit['paraBirimi'] }) {
  return <p className="t-tutar">{kurus === null ? '—' : paraMetni(kurus, para)}</p>;
}

function Vade({ vade, kalanGun }: { vade: string | null; kalanGun: number | null }) {
  return <p className="t-meta">{vade === null ? 'Tarih eksik' : tarihMetni(vade)} · {kalanGunMetni(kalanGun)}</p>;
}

function GrupUstu<T extends { dilim: VadeDilimi }>({ g, adet }: { g: Grup<T>; adet: string }) {
  const ton = dilimEnKotu(g.satirlar.map((s) => s.dilim));
  return (
    <div className="t-grup-ust" ref={vurguRef(tonVurgusu(ton))}>
      <DurumNoktasi ton={ton} />
      <h4 className="ozel-ad t-grup-baslik">{g.ad}</h4>
      <span className="t-grup-ozet">{g.satirlar.length} {adet}</span>
    </div>
  );
}

export function TaksitKartlari({ taksitler }: { taksitler: readonly Taksit[] }) {
  if (taksitler.length === 0) return <BosDurum metin="Bekleyen taksit yok." />;
  return (
    <>
      {musteriGruplari(taksitler).map((g) => (
        <section key={g.id} className="t-grup" aria-label={`Taksitler · ${g.ad}`}>
          <GrupUstu g={g} adet="taksit" />
          <ul className="t-izgara">
            {g.satirlar.map((t) => (
              <li key={t.id}>
                <article className="t-kart" data-vurgu="" ref={vurguRef(tonVurgusu(DILIM_TONU[t.dilim]))}>
                  <div className="t-kart-ust">
                    <h5 className="t-kart-baslik">{t.etiket}</h5>
                  </div>
                  <Tutar kurus={t.tutarKurus} para={t.paraBirimi} />
                  <Vade vade={t.vadeTarihi} kalanGun={t.kalanGun} />
                  <div className="t-kart-eylem">
                    <DilimRozeti dilim={t.dilim} />
                    {t.etkinDurum === 'gecikti' && <DurumRozeti ton="hata" etiket="Gecikti" />}
                  </div>
                </article>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

export function HizmetKartlari({ hizmetler }: { hizmetler: readonly Hizmet[] }) {
  if (hizmetler.length === 0) return <BosDurum metin="Yaklaşan hizmet yenilemesi yok." />;
  return (
    <>
      {musteriGruplari(hizmetler).map((g) => (
        <section key={g.id} className="t-grup" aria-label={`Hizmetler · ${g.ad}`}>
          <GrupUstu g={g} adet="hizmet" />
          <ul className="t-izgara">
            {g.satirlar.map((h) => {
              const ek = alanAdiEki(h.etiket, h.alanAdi);
              return (
                <li key={h.id}>
                  <article className="t-kart" data-vurgu="" ref={vurguRef(tonVurgusu(DILIM_TONU[h.dilim]))}>
                    <div className="t-kart-ust">
                      <h5 className="t-kart-baslik">{h.etiket}</h5>
                      {ek !== null && <span className="t-meta">{ek}</span>}
                    </div>
                    <Tutar kurus={h.tutarKurus} para={h.paraBirimi} />
                    <Vade vade={h.vadeTarihi} kalanGun={h.kalanGun} />
                    {h.domainUyusmazligi !== null && (
                      <p className="t-serit" data-ton="uyari">
                        <Ikon ad="ucgen" />
                        <span>
                          Hizmet: {tarihMetni(h.domainUyusmazligi.hizmetBitisTarihi)} · Domain: {tarihMetni(h.domainUyusmazligi.domainBitisTarihi)}. {h.domainUyusmazligi.uyari}
                        </span>
                      </p>
                    )}
                    <div className="t-kart-eylem"><DilimRozeti dilim={h.dilim} /></div>
                  </article>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}
