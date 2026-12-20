// Coolify panelleri için okuma/yazma anahtarı kurulumu. Ortak sır formu ve iki adımlı sil düğmesi
// da burada (Telegram kartı da kullanır). Sır yalnız gönderim anında yerel değişkende durur.
import { useId, useRef, useState, type FormEvent } from 'react';
import {
  BaglantiCoolifyYazSonucuSemasi, BaglantiTamamSonucuSemasi, COOLIFY_TOKEN_DESENI,
  type BaglantiDurumSonucu, type BaglantiSirHedefi,
} from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { kurumAdi } from '../../ortak/kurumlar.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import type { Ton } from '../../tasarim/ton.js';
import { vurguRef } from '../../tasarim/vurgu.js';
import { coolifyHedefi, HAL_ETIKETI, HAL_TONU, type BaglantiHali } from './baglantiDurumu.js';
import { ANAHTAR, BOS_PANEL, formSonucu, TOKEN_BICIMI, YAZMA_NOTU, type FormSonucu } from './metinler.js';

type Panel = BaglantiDurumSonucu['coolify'][number];

/** Sonucu role=status ya da role=alert ile çizer. */
export function SonucSatiri({ sonuc }: { sonuc: FormSonucu }) {
  if (sonuc === null) return null;
  return sonuc.ok
    ? <p role="status" className="basari">{sonuc.metin}</p>
    : <p role="alert" className="hata">{sonuc.metin}</p>;
}

interface SirFormuOzellikleri {
  etiket: string;
  dugme: string;
  desen: RegExp;
  bicimHatasi?: string;
  devreDisi?: boolean;
  gonder(deger: string): Promise<FormSonucu>;
}

/** Tek alanlı sır formu: alan denetimsizdir, gönderimde değer okunur ve alan hemen boşaltılır. */
export function SirFormu({ etiket, dugme, desen, bicimHatasi = TOKEN_BICIMI, devreDisi = false, gonder }: SirFormuOzellikleri) {
  const alan = useId();
  const [sonuc, setSonuc] = useState<FormSonucu>(null);
  const [mesgul, setMesgul] = useState(false);
  const kilit = useRef(false);

  async function gonderildi(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const girdi = form.elements.namedItem('sir');
    const deger = girdi instanceof HTMLInputElement ? girdi.value.trim() : '';
    form.reset(); // sır DOM'da kalmaz
    if (kilit.current) return;
    if (!desen.test(deger)) return setSonuc({ ok: false, metin: bicimHatasi });
    kilit.current = true;
    setMesgul(true);
    setSonuc(null);
    try {
      const s = await gonder(deger);
      if (s !== null) setSonuc(s);
    } finally {
      kilit.current = false;
      setMesgul(false);
    }
  }

  return (
    <form onSubmit={(e) => void gonderildi(e)}>
      <label htmlFor={alan}>{etiket}</label>
      <div className="satir-dugmeler">
        <input id={alan} name="sir" type="password" autoComplete="off" spellCheck={false} autoCapitalize="off"
          disabled={devreDisi || mesgul} />
        <button type="submit" disabled={devreDisi || mesgul}>{dugme}</button>
      </div>
      <SonucSatiri sonuc={sonuc} />
    </form>
  );
}

/** İki adımlı silme: ilk tık onay sorar, Onayla `baglanti.sirSil` gönderir. */
export function SilDugmesi({ etiket, hedef, bitti }: { etiket: string; hedef: BaglantiSirHedefi; bitti(): void }) {
  const { istemci } = useOfis();
  const [onay, setOnay] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const [sonuc, setSonuc] = useState<FormSonucu>(null);

  async function sil() {
    setMesgul(true);
    const s = formSonucu(await istemci.cagir('baglanti.sirSil', { hedef }, BaglantiTamamSonucuSemasi), () => `${etiket} silindi.`);
    setMesgul(false);
    setOnay(false);
    if (s === null) return;
    setSonuc(s);
    if (s.ok) bitti();
  }

  return (
    <div>
      {onay ? (
        <div className="satir-dugmeler">
          <span>Silmek istediğine emin misin?</span>
          <button type="button" disabled={mesgul} onClick={() => void sil()}>Onayla</button>
          <button type="button" className="ikincil" disabled={mesgul} onClick={() => setOnay(false)}>Vazgeç</button>
        </div>
      ) : (
        <button type="button" className="ikincil kucuk" onClick={() => { setSonuc(null); setOnay(true); }}>{etiket} sil</button>
      )}
      <SonucSatiri sonuc={sonuc} />
    </div>
  );
}

const ANAHTAR_TONU: Record<Panel['okuma'], Ton> = { var: 'iyi', yok: 'uyari', gecersiz: 'hata' };
const ANAHTAR_HALI: Record<Panel['okuma'], BaglantiHali> = { var: 'bagli', yok: 'eksik', gecersiz: 'hatali' };

function AnahtarBolumu({ panel, tur, yenile }: { panel: Panel; tur: 'okuma' | 'yazma'; yenile(): void }) {
  const { istemci } = useOfis();
  const ad = tur === 'okuma' ? 'Okuma anahtarı' : 'Yazma anahtarı';
  const durum = panel[tur];
  return (
    <div id={coolifyHedefi(panel.panelId, tur)}>
      <p><strong>{ad}:</strong> <DurumRozeti ton={ANAHTAR_TONU[durum]} etiket={ANAHTAR[durum]} kucuk /></p>
      <details className="t-acilir" open={durum === 'yok' && tur === 'okuma'}>
        <summary>{durum === 'var' ? 'Değiştir' : 'Anahtar gir'}</summary>
        <SirFormu etiket={`${ad} (API token)`} dugme="Dene ve kaydet" desen={COOLIFY_TOKEN_DESENI}
          gonder={async (token) => {
            const s = formSonucu(
              await istemci.cagir('baglanti.coolifyYaz', { panelId: panel.panelId, tur, token }, BaglantiCoolifyYazSonucuSemasi),
              (v) => `Panel yanıt verdi (sürüm ${v.surum}); anahtar kaydedildi.`,
            );
            if (s?.ok === true) yenile();
            return s;
          }} />
        {durum !== 'yok' && (
          <SilDugmesi etiket={ad} hedef={{ tur: 'coolify', panelId: panel.panelId, anahtar: tur }} bitti={yenile} />
        )}
      </details>
    </div>
  );
}

function PanelKarti({ panel, yenile }: { panel: Panel; yenile(): void }) {
  const { kurumlar } = useOfis();
  const renk = kurumlar.find((k) => k.id === panel.kurumId)?.renk ?? null;
  const hal = ANAHTAR_HALI[panel.okuma];
  return (
    <div role="group" aria-label={panel.panelId} className="t-kart" data-vurgu data-ton={HAL_TONU[hal]} ref={vurguRef(renk)}>
      <div className="t-kart-ust">
        <h4 className="t-kart-baslik">{panel.panelId}</h4>
        <DurumRozeti ton={HAL_TONU[hal]} etiket={HAL_ETIKETI[hal]} />
      </div>
      <p className="t-meta">Kurum: {kurumAdi(kurumlar, panel.kurumId)}</p>
      <AnahtarBolumu panel={panel} tur="okuma" yenile={yenile} />
      <AnahtarBolumu panel={panel} tur="yazma" yenile={yenile} />
      {panel.okuma === 'var' && <p className="t-meta">Kayıtlı anahtarın panelde hâlâ geçerli olduğu Ortamlar sekmesinde denetlenir.</p>}
      <p className="t-meta">{YAZMA_NOTU}</p>
    </div>
  );
}

export function CoolifyKarti({ paneller, yenile }: { paneller: readonly Panel[]; yenile(): void }) {
  return (
    <section aria-label="Coolify panelleri">
      {paneller.length === 0 ? <p className="t-bos">{BOS_PANEL}</p> : (
        <ul className="t-izgara">
          {paneller.map((p) => <li key={p.panelId}><PanelKarti panel={p} yenile={yenile} /></li>)}
        </ul>
      )}
    </section>
  );
}
