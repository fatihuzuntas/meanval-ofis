import {
  CoolifyDeploySemasi, CoolifyPaneliSemasi, CoolifyUygulamasiSemasi, HijyenRaporuSemasi, HijyenUyarisiSemasi,
  OrtamYenileSonucuSemasi, SahneYerlesimGirdisiSemasi,
} from '@ofis/contracts';
import { useCallback, useMemo, useState } from 'react';
import { useModRev, useOfis, useVeri } from '../durum/baglam.js';
import { BosDurum, Yukleniyor } from '../tasarim/Durum.js';
import { AramaKutusu } from '../ortak/AramaKutusu.js';
import { aramaAktifMi } from '../ortak/arama.js';
import { TUMU } from '../ortak/kurumlar.js';
import { GoreliZaman, useSimdi } from '../tasarim/zaman.js';
import { CoolifyKartlari } from './ortamlar/CoolifyPanelleri.js';
import { Envanter } from './ortamlar/Envanter.js';
import { Gozlem } from './ortamlar/Gozlem.js';
import { Kesif } from './ortamlar/Kesif.js';
import { hijyenAramaSuz, panelleriAramaSuz } from './ortamlar/ortamDurumu.js';
import { OrtamOzeti } from './ortamlar/OrtamOzeti.js';

export { CoolifyKartlari, Gozlem };

// Host takma adları boşluk içerebilir. Bunlar yalnız okunur görünümde kullanılır.
export const GorunenKimlikSemasi = SahneYerlesimGirdisiSemasi.shape.kurumlar.element.shape.id;
export const CoolifyUygulamaGorunumuSemasi = CoolifyUygulamasiSemasi.extend({
  uuid: GorunenKimlikSemasi,
  sonDeploy: CoolifyDeploySemasi.extend({ deploymentUuid: GorunenKimlikSemasi }).nullable(),
});
export const CoolifyGorunumSemasi = CoolifyPaneliSemasi.extend({
  panelId: GorunenKimlikSemasi,
  kurumId: GorunenKimlikSemasi,
  uygulamalar: CoolifyUygulamaGorunumuSemasi.array(),
});
const OrtamGorunumSemasi = OrtamYenileSonucuSemasi.extend({
  coolify: CoolifyGorunumSemasi.array(),
  hijyen: HijyenRaporuSemasi.extend({
    uyarilar: HijyenUyarisiSemasi.extend({
      hesapId: GorunenKimlikSemasi.nullable(), projeId: GorunenKimlikSemasi.nullable(),
    }).array(),
  }),
});

export function Ortamlar({ aktif }: { aktif: boolean }) {
  const { istemci, kurum, kayitModu } = useOfis();
  const modRev = useModRev(istemci);
  const kurumId = kayitModu || kurum === TUMU ? undefined : kurum;
  return aktif ? <OrtamIcerigi key={JSON.stringify([modRev, kayitModu, kurumId])} kurumId={kurumId} /> : null;
}

function OrtamIcerigi({ kurumId }: { kurumId: string | undefined }) {
  const { istemci, kayitModu, kurumlar } = useOfis();
  const [arama, setArama] = useState('');
  const [kesifSayisi, setKesifSayisi] = useState(0);
  const [sabit, setSabit] = useState<ReadonlySet<string>>(new Set());
  // Onay bekleyen kart olan uygulamalar arama süzgecinde gizlenmez.
  const sabitDegisti = useCallback((uuid: string, b: boolean) => setSabit((o) => {
    if (o.has(uuid) === b) return o;
    const y = new Set(o);
    if (b) y.add(uuid); else y.delete(uuid);
    return y;
  }), []);
  const simdi = useSimdi();
  const { veri, hata, yukleniyor, yenile } = useVeri(
    () => istemci.cagir('ortam.yenile', kurumId === undefined ? {} : { kurumId },
      kayitModu ? OrtamGorunumSemasi : OrtamYenileSonucuSemasi),
    'ortamlar',
  );
  const hijyen = veri?.hijyen;
  const aramaAcik = aramaAktifMi(arama);
  const paneller = useMemo(
    () => (veri === null ? [] : panelleriAramaSuz(veri.coolify, arama, kurumlar, sabit)), [veri, arama, kurumlar, sabit]);
  const hijyenSuzulmus = useMemo(() => (hijyen === undefined ? undefined : hijyenAramaSuz(hijyen, arama)), [hijyen, arama]);
  const hijyenVar = hijyenSuzulmus !== undefined && (hijyenSuzulmus.mcp.length > 0 || hijyenSuzulmus.uyarilar.length > 0);
  const bos = aramaAcik && paneller.length === 0 && !hijyenVar && kesifSayisi === 0;
  return (
    <div className="sekme-icerigi">
      <div className="sekme-basligi">
        <h2>Ortamlar</h2>
        <button type="button" className="ikincil" disabled={yukleniyor} onClick={yenile}>Yenile</button>
        {yukleniyor && veri !== null && <span className="t-meta" role="status">Yenileniyor…</span>}
        {veri?.observedAt != null && <span className="t-meta">Son gözlem <GoreliZaman ms={veri.observedAt} simdi={simdi} /></span>}
      </div>
      {yukleniyor && veri === null && <Yukleniyor metin="Ortamlar yenileniyor…" satir={2} />}
      {hata !== null && <p role="alert" className="hata">{veri !== null && 'Son başarılı görünüm gösteriliyor. '}{hata}</p>}
      {veri !== null && hijyen !== undefined && (
        <>
          <OrtamOzeti paneller={veri.coolify} />
          <AramaKutusu deger={arama} degisti={setArama} ad="Ortamlarda ara"
            sonuc={aramaAcik ? paneller.reduce((t, p) => t + Math.max(p.uygulamalar.length, 1), 0) + (hijyenSuzulmus?.mcp.length ?? 0) + (hijyenSuzulmus?.uyarilar.length ?? 0) + kesifSayisi : undefined} />
          {bos && <BosDurum metin="Eşleşen yok" />}
          {(!aramaAcik || paneller.length > 0) && (
            <section aria-label="Coolify">
              <h3>Coolify</h3>
              <CoolifyKartlari paneller={paneller} yazma sabitDegisti={sabitDegisti} />
            </section>
          )}
        </>
      )}
      <Kesif kurumId={kurumId} arama={arama} eslesmeDegisti={setKesifSayisi} />
      {veri !== null && hijyen !== undefined && (
        <>
          <Envanter hijyen={hijyenSuzulmus ?? hijyen} kayitModu={kayitModu} aramaAcik={aramaAcik} />
        </>
      )}
    </div>
  );
}
