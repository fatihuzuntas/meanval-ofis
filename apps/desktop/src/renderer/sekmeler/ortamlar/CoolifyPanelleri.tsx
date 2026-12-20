// Coolify panelleri: kurum başına renkli grup, panel kartı, uygulama kartları ızgarası.
import { useCallback } from 'react';
import type { CoolifyPaneli, CoolifyUygulamasi } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { zamanMetni } from '../../ortak/bicim.js';
import { kurumAdi } from '../../ortak/kurumlar.js';
import { BosDurum } from '../../tasarim/Durum.js';
import { Ikon } from '../../tasarim/Ikon.js';
import { DurumNoktasi, DurumRozeti } from '../../tasarim/Rozet.js';
import { enKotuTon, TON_ONCELIGI, type Ton } from '../../tasarim/ton.js';
import { vurguRef } from '../../tasarim/vurgu.js';
import { GoreliZaman, useSimdi } from '../../tasarim/zaman.js';
import { CoolifyYazmaDugmeleri } from '../CoolifyYazma.js';
import { Gozlem } from './Gozlem.js';
import { DEPLOY, panelleriSirala, panelTonu, SAGLIK, sorunMetni, UYGULAMA, uygulamaDurumu, uygulamalariSirala } from './ortamDurumu.js';

/** Bağlantılar sekmesini açar (SuAn.tsx sekmeyiAc kalıbı). */
export function baglantilariAc(): void {
  const sekme = document.getElementById('sekme-baglantilar');
  sekme?.focus();
  sekme?.click();
}

export function BaglantilariAcDugmesi() {
  return <button type="button" className="ikincil kucuk" onClick={baglantilariAc}>Bağlantılar’ı aç</button>;
}

function DeployMetni({ u, simdi }: { u: CoolifyUygulamasi; simdi: number }) {
  const d = u.sonDeploy;
  if (d === null) return <div className="t-meta">{u.deployIncelendi ? 'Dağıtım kaydı yok' : 'Dağıtım incelenmedi'}</div>;
  const bitis = d.deploymentFinishedAt;
  const basla = d.deploymentStartedAt;
  return (
    <div className="t-meta">
      Son dağıtım {DEPLOY[d.deploymentStatus]}
      {bitis !== null ? <> · <GoreliZaman ms={bitis} simdi={simdi} /></>
        : basla !== null ? <> · <GoreliZaman ms={basla} simdi={simdi} /> başladı</> : null}
    </div>
  );
}

type SabitDegisti = (uuid: string, bekliyor: boolean) => void;

function UygulamaKarti(p: { u: CoolifyUygulamasi; sira: number; panelId: string; yazma: boolean; simdi: number; sabitDegisti?: SabitDegisti | undefined }) {
  const { kayitModu } = useOfis();
  const { u, sabitDegisti } = p;
  const bekliyor = useCallback((b: boolean) => sabitDegisti?.(u.uuid, b), [sabitDegisti, u.uuid]);
  const durum = uygulamaDurumu(u);
  return (
    <li className="t-kart" data-ton={durum.ton}>
      <div className="t-kart-ust">
        <strong className="t-kesik">{kayitModu ? `Uygulama ${p.sira + 1}` : (u.ad ?? u.uuid)}</strong>
        <DurumRozeti {...durum} />
      </div>
      <div className="t-meta">{UYGULAMA[u.durum]} · {SAGLIK[u.saglik]}</div>
      {!kayitModu && u.fqdn.length > 0 && <div className="t-meta t-kesik">{u.fqdn.join(' · ')}</div>}
      <DeployMetni u={u} simdi={p.simdi} />
      {p.yazma && !kayitModu && (
        <div className="t-kart-eylem"><CoolifyYazmaDugmeleri panelId={p.panelId} uuid={u.uuid} ad={u.ad ?? u.uuid} bekliyor={bekliyor} /></div>
      )}
    </li>
  );
}

function PanelKarti({ panel, yazma, simdi, sabitDegisti }: { panel: CoolifyPaneli; yazma: boolean; simdi: number; sabitDegisti?: SabitDegisti | undefined }) {
  const { kayitModu } = useOfis();
  const sorun = panel.sorun;
  return (
    <details open className="t-kart t-acilir" data-ton={panelTonu(panel)}>
      <summary><DurumNoktasi ton={panelTonu(panel)} />{panel.panelId} · {panel.durum === 'incelendi' ? 'İncelendi' : 'İncelenmedi'}
        {panel.surum !== null && <span className="t-cip">{panel.surum}</span>}
      </summary>
      <Gozlem veri={panel} />
      {sorun != null && <p role="status" className="t-serit" data-ton="hata">
        <Ikon ad="carpi" />Son okuma tamamlanamadı ({zamanMetni(sorun.zaman)}): {sorunMetni(sorun)}
      </p>}
      {sorun != null && !kayitModu && (sorun.neden === 'anahtar_yok' || sorun.neden === 'yetki') && <BaglantilariAcDugmesi />}
      {panel.durum === 'incelendi' && (panel.uygulamalar.length === 0
        ? <p className="ipucu">Uygulama kaydı yok.</p>
        : <ul className="t-izgara">{uygulamalariSirala(panel.uygulamalar).map(({ uygulama, sira }) => (
          <UygulamaKarti key={uygulama.uuid} u={uygulama} sira={sira} panelId={panel.panelId} yazma={yazma} simdi={simdi} sabitDegisti={sabitDegisti} />
        ))}</ul>)}
    </details>
  );
}

/** `sabitDegisti`: onay bekleyen kart bildirimi (Ortamlar araması bu uygulamaları gizlemez). */
export function CoolifyKartlari({ paneller, yazma = false, sabitDegisti }: { paneller: readonly CoolifyPaneli[]; yazma?: boolean; sabitDegisti?: SabitDegisti }) {
  const { kurumlar, kayitModu } = useOfis();
  const simdi = useSimdi();
  if (paneller.length === 0) {
    return <BosDurum metin="Coolify paneli bulunamadı." ikon="sunucu" eylem={!kayitModu ? <BaglantilariAcDugmesi /> : undefined} />;
  }
  const gruplar = [...Map.groupBy(panelleriSirala(paneller), (p) => p.kurumId)]
    .map(([id, grup]) => ({ id, grup, ton: enKotuTon(grup.map(panelTonu)) as Ton }))
    .map((g, i) => ({ ...g, i }))
    .sort((a, b) => TON_ONCELIGI[a.ton] - TON_ONCELIGI[b.ton] || a.i - b.i);
  return <>{gruplar.map(({ id, grup, ton }) => {
    const renk = kurumlar.find((k) => k.id === id)?.renk ?? null;
    const sayi = grup.reduce((t, p) => t + p.uygulamalar.length, 0);
    return (
      <section key={id} className="t-grup">
        <div className="t-grup-ust" ref={vurguRef(kayitModu ? null : renk)}>
          <DurumNoktasi ton={ton} />
          <h4 className="ozel-ad t-grup-baslik">{kayitModu ? id : kurumAdi(kurumlar, id)}</h4>
          <span className="t-grup-ozet">{grup.length} panel · {sayi} uygulama</span>
        </div>
        {grup.map((panel) => <PanelKarti key={panel.panelId} panel={panel} yazma={yazma} simdi={simdi} sabitDegisti={sabitDegisti} />)}
      </section>
    );
  })}</>;
}
