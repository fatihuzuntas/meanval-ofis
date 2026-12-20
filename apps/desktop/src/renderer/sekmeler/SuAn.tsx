import { useEffect, useEffectEvent, useId, useMemo, useState, type ReactNode } from 'react';
import {
  CalistirLogSonucuSemasi, SahneYerlesimSonucuSemasi, SimdiDurumSonucuSemasi,
  type SimdiDurumParams, type SimdiDurumSonucu, type SimdiSureci, type SimdiUygulamasi,
} from '@ofis/contracts';
import { useModRev, useOfis, useOlaySurumu, useVeri } from '../durum/baglam.js';
import { HataSeridi, Yukleniyor } from '../tasarim/Durum.js';
import './suan.css';
import { zamanMetni } from '../ortak/bicim.js';
import { kurumAdi, TUMU } from '../ortak/kurumlar.js';
import { hesapGorunenAdi, hesapTakmaAdlari, pencereEtiketi } from '../ortak/kota.js';
import { CoolifyGorunumSemasi, CoolifyKartlari, GorunenKimlikSemasi, Gozlem } from './Ortamlar.js';
import { GunlukBrifing, type OrtamGorunumu } from './GunlukBrifing.js';
import { gorevKayitlari } from './gorev/gorevDurumu.js';

const CALISAN = {
  kuyrukta: 'Kuyrukta', basliyor: 'Başlıyor', calisiyor: 'Çalışıyor',
  onay_bekliyor: 'Onay bekliyor', limit_bekliyor: 'Limit bekliyor',
};
const UYGULAMA = {
  basliyor: 'Başlıyor', hazir: 'Hazır', saglikli: 'Sağlıklı', yanitsiz: 'Yanıtsız',
  durdu: 'Durdu', coktu: 'Çöktü', sahipsiz: 'Sahipsiz',
};
const BASLATAN = { ofis: 'Ofis', kosu: 'Koşu', dis: 'Dış süreç', bilinmiyor: 'Bilinmiyor' };
const ARAC = {
  command: 'Komut', file_change: 'Dosya değişikliği', read: 'Okuma', search: 'Arama',
  mcp: 'MCP', web_search: 'Web arama', subagent: 'Alt ajan',
};
const PENCERE = { allowed: 'Açık', allowed_warning: 'Uyarı', rejected: 'Reddedildi' };
export const HESAP_SAGLIGI = {
  hazir: 'Hazır', limitli: 'Limitli', oturumYok: 'Oturum yok', kurulumYok: 'Kurulum yok', bilinmiyor: 'Bilinmiyor',
};
export const SimdiGorunumuSemasi = SimdiDurumSonucuSemasi.extend({
  employees: SimdiDurumSonucuSemasi.shape.employees.element.extend({
    calisanId: GorunenKimlikSemasi,
    gorevId: GorunenKimlikSemasi,
    runId: GorunenKimlikSemasi,
    projeId: GorunenKimlikSemasi.nullable(),
    kurumId: GorunenKimlikSemasi.nullable(),
    hesapId: GorunenKimlikSemasi.nullable(),
    sessionId: GorunenKimlikSemasi.nullable(),
    ustRunId: GorunenKimlikSemasi.nullable(),
  }).array(),
  applications: SimdiDurumSonucuSemasi.shape.applications.element.extend({
    procId: GorunenKimlikSemasi.nullable(),
    projeId: GorunenKimlikSemasi.nullable(),
    kurumId: GorunenKimlikSemasi.nullable(),
    profilId: GorunenKimlikSemasi.nullable(),
    runId: GorunenKimlikSemasi.nullable(),
  }).array(),
  sessions: SimdiDurumSonucuSemasi.shape.sessions.element.extend({
    runId: GorunenKimlikSemasi.nullable(),
    projeId: GorunenKimlikSemasi.nullable(),
    kurumId: GorunenKimlikSemasi.nullable(),
    hesapId: GorunenKimlikSemasi.nullable(),
    sessionId: GorunenKimlikSemasi.nullable(),
  }).array(),
  deployments: CoolifyGorunumSemasi.array(),
  quotas: SimdiDurumSonucuSemasi.shape.quotas.element.extend({
    hesapId: GorunenKimlikSemasi,
  }).array(),
  kurumKullanimi: SimdiDurumSonucuSemasi.shape.kurumKullanimi.element.extend({
    kurumId: GorunenKimlikSemasi,
  }).array(),
});

export function SuAn({ aktif }: { aktif: boolean }) {
  const { istemci, kurum, kayitModu } = useOfis();
  const modRev = useModRev(istemci);
  const kurumId = kayitModu || kurum === TUMU ? undefined : kurum;
  return aktif ? <SimdiFiltreleri key={JSON.stringify([modRev, kayitModu, kurumId])} kurumId={kurumId} /> : null;
}

type Arac = { yenile: () => void; yukleniyor: boolean; gozlem: number | null };

// Anlık görüntü zamanı ve Yenile: süzgeç satırının sonunda (kayıt modunda tek başına)
function YenileAraci({ arac }: { arac: Arac | null }) {
  if (arac === null) return null;
  return (
    <span className="suan-yenile">
      {arac.gozlem !== null && <span className="ipucu">Anlık görüntü {zamanMetni(arac.gozlem)}</span>}
      <button type="button" className="ikincil" disabled={arac.yukleniyor} onClick={arac.yenile}>Yenile</button>
    </span>
  );
}

function SimdiFiltreleri({ kurumId }: { kurumId: string | undefined }) {
  const { istemci, kayitModu } = useOfis();
  const [ortam, setOrtam] = useState<OrtamGorunumu | null>(null);
  const [arac, setArac] = useState<Arac | null>(null);
  const [projeId, setProje] = useState('');
  const [calisanId, setCalisan] = useState('');
  const projeSecici = useId();
  const calisanSecici = useId();
  const { veri } = useVeri(() => istemci.cagir('sahne.yerlesim', {}, SahneYerlesimSonucuSemasi), 'simdi.kadro', !kayitModu);
  const girdi = veri?.girdi;
  const projeler = girdi?.projeler.filter((p) => !p.uzak && (kurumId === undefined || p.kurum === kurumId)) ?? [];
  const calisanlar = [...new Set([...(girdi?.calisanlar.map((c) => c.id) ?? []), ...projeler.map((p) => p.id)])];
  const filtre: SimdiDurumParams = {
    ...(kurumId === undefined ? {} : { kurumId }),
    ...(projeId === '' ? {} : { projeId }),
    ...(calisanId === '' ? {} : { calisanId }),
  };
  return (
    <div className="sekme-icerigi">
      <div className="sekme-basligi"><h2>Şu An</h2></div>
      <GunlukBrifing ortam={ortam} anahtar={JSON.stringify(filtre)} kapsam={kapsamMetni(filtre)} />
      {!kayitModu && <search className="satir-dugmeler suan-suzgec">
        <label htmlFor={projeSecici}>Proje</label>
        <select id={projeSecici} value={projeId} onChange={(e) => { setProje(e.target.value); setCalisan(''); }}>
          <option value="">Tüm projeler</option>
          {projeler.map((p) => <option key={p.id} value={p.id}>{p.id}</option>)}
        </select>
        <label htmlFor={calisanSecici}>Çalışan</label>
        <select id={calisanSecici} value={calisanId} onChange={(e) => { setCalisan(e.target.value); setProje(''); }}>
          <option value="">Tüm çalışanlar</option>
          {calisanlar.map((id) => <option key={id} value={id}>{id}</option>)}
        </select>
        <YenileAraci arac={arac} />
      </search>}
      {kayitModu && <div className="satir-dugmeler"><YenileAraci arac={arac} /></div>}
      <SimdiIcerigi key={JSON.stringify(filtre)} filtre={filtre} ortamBildir={setOrtam} aracBildir={setArac} />
    </div>
  );
}

// Ortam satırının seçili kapsamı (görev sayıları ayrıca tüm kurumlar kalır). Host panelleri yalnız kurum ve
// projeye göre süzer: çalışan seçimi ortam sayısını daraltmaz, etiket bunu açıkça söyler.
function kapsamMetni(f: SimdiDurumParams): string {
  const parcalar = [f.kurumId === undefined ? 'tüm kurumlar' : `kurum ${f.kurumId}`];
  if (f.projeId !== undefined) parcalar.push(`proje ${f.projeId}`);
  if (f.calisanId !== undefined) parcalar.push('çalışana göre süzülmez');
  return parcalar.join(' · ');
}

function SimdiIcerigi({ filtre, ortamBildir, aracBildir }: {
  filtre: SimdiDurumParams; ortamBildir: (o: OrtamGorunumu | null) => void; aracBildir: (a: Arac | null) => void;
}) {
  const { istemci, olaylar, kayitModu } = useOfis();
  const { veri, hata, yukleniyor, yenile } = useVeri(
    () => istemci.cagir('simdi.durum', filtre, kayitModu ? SimdiGorunumuSemasi : SimdiDurumSonucuSemasi), 'simdi',
  );
  const deployments = veri?.deployments;
  const filtreAnahtari = JSON.stringify(filtre);
  // Hata süresince son başarılı sayım güncel gösterilmez (useVeri eski veriyi korur).
  const ortamHatasi = hata !== null;
  useEffect(() => {
    if (ortamHatasi) ortamBildir({ anahtar: filtreAnahtari, paneller: [], hata: true });
    else ortamBildir(deployments === undefined ? null : { anahtar: filtreAnahtari, paneller: deployments });
    return () => ortamBildir(null);
  }, [deployments, filtreAnahtari, ortamBildir, ortamHatasi]);
  const gozlem = veri?.observedAt ?? null;
  const zamanliYenile = useEffectEvent(() => yenile());
  // yenile her çizimde yeni kimlik alır: kararlı sarmalayıcıyla bildirilir (döngü olmaz)
  useEffect(() => {
    aracBildir({ yenile: () => zamanliYenile(), yukleniyor, gozlem });
    return () => aracBildir(null);
  }, [aracBildir, yukleniyor, gozlem]);
  const olaylaYenile = useEffectEvent((id: number) => {
    if (!yukleniyor && id > (veri?.eventCursor ?? 0)) yenile();
  });
  useEffect(() => olaylar.dinle((o) => {
    if (o.type === 'now.updated') olaylaYenile(o.id);
  }), [olaylar]);
  useEffect(() => {
    if (yukleniyor) return;
    // Host tik yapmıyorken dış oturumlar için görünür panel de gözlemi tetikler.
    const zamanlayici = setTimeout(zamanliYenile, 5_000);
    return () => clearTimeout(zamanlayici);
  }, [yukleniyor]);

  return (
    <>
      {veri === null && hata === null && <Yukleniyor metin="Anlık görüntü alınıyor…" satir={3} />}
      {hata !== null && <HataSeridi metin={<>{veri !== null && 'Son başarılı görünüm gösteriliyor. '}{hata}</>} yenidenDene={yenile} mesgul={yukleniyor} />}
      {veri !== null && <SimdiKartlari veri={veri} />}
    </>
  );
}

function Bolum({ ad, bos, children }: { ad: string; bos?: string | undefined; children?: ReactNode }) {
  return <section className="kart" aria-label={ad}><h3>{ad}</h3>{bos === undefined ? children : <p className="ipucu">{bos}</p>}</section>;
}

function SimdiKartlari({ veri }: { veri: SimdiDurumSonucu }) {
  const { kurumlar, kayitModu, olaylar } = useOfis();
  const surum = useOlaySurumu(olaylar);
  const gorevler = useMemo(() => gorevKayitlari(olaylar.olaylar, olaylar.uzlastirma), [olaylar, surum]);
  const dis = veri.sessions.filter((o) => o.kapsam === 'dis');
  const ofis = veri.sessions.filter((o) => o.kapsam === 'ofis');
  const hesapHaritasi = useMemo(
    () => hesapTakmaAdlari([
      ...veri.quotas.map((k) => k.hesapId),
      ...veri.employees.map((c) => c.hesapId),
      ...veri.sessions.map((o) => o.hesapId),
    ]),
    [veri.quotas, veri.employees, veri.sessions],
  );
  const deploySayisi = veri.deployments.flatMap((p) => p.uygulamalar).filter((u) =>
    u.sonDeploy?.deploymentStatus === 'queued' || u.sonDeploy?.deploymentStatus === 'in_progress').length;

  return (
    <>
      <ul className="ozet-listesi suan-sayilar" aria-label="Operasyon sayıları">
        <li>{new Set(veri.employees.map((c) => c.calisanId)).size} çalışan</li>
        <li>{veri.applications.length} uygulama</li>
        <li>{dis.filter((o) => o.durum === 'acik').length} dış CLI</li>
        <li>{deploySayisi} etkin dağıtım</li>
        <li>{veri.bekleyenOnay} bekleyen onay</li>
      </ul>
      <Bolum ad="Çalışanlar" bos={veri.employees.length === 0 ? 'Etkin çalışan yok.' : undefined}>
        <ul>{veri.employees.map((c) => {
          const rapor = kayitModu ? undefined : gorevler.find((g) => g.gorevId === c.gorevId)?.raporlar;
          const ust = veri.employees.find((r) => r.runId === c.ustRunId);
          return <li key={c.runId}>
            <strong>{c.calisanId}</strong> · {CALISAN[c.durum]} · {c.saglayici}
            <div>Proje {c.projeId ?? 'bilinmiyor'} · Hesap {hesapGorunenAdi(c.hesapId, c.hesapEtiketi, kayitModu, hesapHaritasi)}</div>
            <div>Model {c.gercekModel ?? 'bilinmiyor'}{c.istenenModel !== null && <> · İstenen {c.istenenModel}</>}
              {c.sonArac !== null && <> · Son araç {ARAC[c.sonArac]}</>}
            </div>
            {c.ustRunId !== null && <div>
              {c.confidence === 'verified' && !c.stale ? 'Üst koşu' : 'Olası üst koşu (eşleşme belirsiz)'}
              {' '}{ust?.calisanId ?? (kayitModu ? 'gizli' : c.ustRunId)}
            </div>}
            <Gozlem veri={c} />
            <details>
              <summary>{kayitModu ? 'Görev ayrıntısı' : `Görev ${c.gorevId.slice(0, 8)}`}</summary>
              {rapor === undefined || rapor.length === 0
                ? <p className="ipucu">Görev raporu bu görünümde yok.</p>
                : rapor.map((r) => <pre className="rapor-metin" key={r.runId}>{r.rapor}</pre>)}
              <button type="button" className="ikincil kucuk" onClick={() => sekmeyiAc('gorevler')}>Görevleri aç</button>
            </details>
          </li>;
        })}</ul>
      </Bolum>
      <Bolum ad="Uygulamalar" bos={veri.applications.length === 0 ? 'Uygulama gözlemi yok.' : undefined}>
        <ul>{veri.applications.map((a) => <UygulamaSatiri key={a.procId ?? surecAnahtari(a.surec)} uygulama={a} />)}</ul>
      </Bolum>
      <Bolum ad="CLI oturumları" bos={veri.sessions.length === 0 ? 'CLI oturumu gözlenmedi.' : undefined}>
        {([['Dış oturumlar', dis], ['Ofis oturumları', ofis]] as const).map(([ad, oturumlar]) => (
          <div key={ad}><h4>{ad}</h4>
            <ul>{oturumlar.map((o) => (
              <li key={surecAnahtari(o.surec)}>
                {o.saglayici}{!kayitModu && <> · PID {o.surec.pid}</>} · {o.durum === 'acik' ? 'Açık' : 'Sona erdi'}
                <div>Proje {o.projeId ?? 'bilinmiyor'} · Kurum {o.kurumId === null ? 'bilinmiyor' : kayitModu ? o.kurumId : kurumAdi(kurumlar, o.kurumId)}</div>
                <div>Model {o.model ?? 'bilinmiyor'} · Hesap {hesapGorunenAdi(o.hesapId, null, kayitModu, hesapHaritasi)}</div>
                {o.eszamanliYazmaOlasiligi && <div className="uyari-kutusu">Eşzamanlı yazma olasılığı</div>}
                <Gozlem veri={o} />
              </li>
            ))}</ul>
          </div>
        ))}
      </Bolum>
      <section aria-label="Dağıtımlar"><h3>Dağıtımlar</h3><CoolifyKartlari paneller={veri.deployments} /></section>
      <Bolum ad="Kotalar" bos={veri.quotas.length === 0 && veri.kurumKullanimi.length === 0 ? 'Kota gözlemi yok.' : undefined}>
        <ul>{veri.quotas.map((k) => (
          <li key={k.hesapId}>
            <strong>{hesapGorunenAdi(k.hesapId, k.hesapEtiketi, kayitModu, hesapHaritasi)}</strong> · {k.saglayici} · {HESAP_SAGLIGI[k.observedAt === null ? 'bilinmiyor' : k.saglik]}
            {k.limitBitis !== null && <div>Limit bitişi {zamanMetni(k.limitBitis)}</div>}
            <Gozlem veri={k} />
            {k.pencereler.length === 0 ? <div>Pencere kullanımı bilinmiyor</div> : <ul>{k.pencereler.map((p) => (
              <li key={p.ad}>{pencereEtiketi(p.ad)} · {p.kullanim === null ? 'Bilinmiyor' : `%${Math.round(p.kullanim * 100)}`}
                {p.durum !== null && <> · {PENCERE[p.durum]}</>}
                {p.sifirlanma !== null && <> · Sıfırlanma {zamanMetni(p.sifirlanma)}</>}
                <div><Gozlem veri={{ ...p, source: k.source }} /></div>
              </li>
            ))}</ul>}
          </li>
        ))}</ul>
        {veri.kurumKullanimi.length > 0 && <ul aria-label="Kurum kullanımı">{veri.kurumKullanimi.map((k) => (
          <li key={k.kurumId}>{kayitModu ? k.kurumId : kurumAdi(kurumlar, k.kurumId)} ·
            Girdi {k.tokenGirdi ?? 'bilinmiyor'} · Çıktı {k.tokenCikti ?? 'bilinmiyor'} ·
            API eşdeğeri tahmini {k.maliyetUsd === null ? '—' : `$${k.maliyetUsd.toFixed(2)}`}
          </li>
        ))}</ul>}
      </Bolum>
    </>
  );
}

function surecAnahtari(s: SimdiSureci | null): string {
  return s === null ? 'bilinmiyor' : `${s.pid}:${s.baslangic}`;
}

function sekmeyiAc(id: 'projeler' | 'gorevler'): void {
  const sekme = document.getElementById(`sekme-${id}`);
  sekme?.focus();
  sekme?.click();
}

function UygulamaSatiri({ uygulama: a }: { uygulama: SimdiUygulamasi }) {
  const { kayitModu } = useOfis();
  return (
    <li>
      <strong>{a.projeId ?? 'Projesi bilinmeyen uygulama'}</strong> · {a.durum === null ? 'Durum bilinmiyor' : UYGULAMA[a.durum]}
      <div>Başlatan {BASLATAN[a.baslatan]} · {a.actualPorts.length === 0 ? 'Dinlenen port bilinmiyor' : a.actualPorts.map((p) => `:${p}`).join(' · ')}
        {a.portIliskisi !== 'verified' && <> · Port eşleşmesi belirsiz</>}
        {a.portObservedAt !== null && <> · Port gözlemi {zamanMetni(a.portObservedAt)}</>}
      </div>
      <Gozlem veri={a} />
      {!kayitModu && a.surecler.length > 0 && <details><summary>Süreç ilişkileri</summary>
        <ul>{a.surecler.map((s) => {
          const ust = a.surecler.find((p) => p.pid === s.ppid && p.baslangic <= s.baslangic);
          return <li key={surecAnahtari(s)}>
            PID {s.pid}
            {ust !== undefined && !a.stale && a.confidence === 'verified'
              ? <> · Üst süreç PID {ust.pid}</> : <> · Üst süreç eşleşmesi belirsiz</>}
          </li>;
        })}</ul>
      </details>}
      {!kayitModu && a.procId !== null && <UygulamaLogu procId={a.procId} />}
      {a.projeId !== null && <button type="button" className="ikincil kucuk" onClick={() => sekmeyiAc('projeler')}>Projeleri aç</button>}
    </li>
  );
}

function UygulamaLogu({ procId }: { procId: string }) {
  const { istemci } = useOfis();
  const [acik, setAcik] = useState(false);
  const { veri, hata, yenile } = useVeri(() => istemci.cagir('calistir.log', { procId }, CalistirLogSonucuSemasi), procId, acik);
  return <details onToggle={(e) => setAcik(e.currentTarget.open)}>
    <summary>Uygulama günlüğü</summary>
    {acik && <>
      <button type="button" className="ikincil kucuk" onClick={yenile}>Günlüğü yenile</button>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {veri?.kesik && <p className="ipucu">Son satırlar gösteriliyor.</p>}
      {veri !== null && <pre className="rapor-metin">{veri.satirlar.join('\n') || 'Günlük boş.'}</pre>}
    </>}
  </details>;
}
