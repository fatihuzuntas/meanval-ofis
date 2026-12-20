// Kişisel sekmesi (v4 §26.6, §27.0, §28.4): Bugün — takvim özeti (önbellekten), kendi yapılacakları, ilaç
// hatırlatmaları ve kişisel vadeler.
// Sahnedeki planlama odası `bugunIstegi` sayacıyla Bugün bölümünü öne getirir (öneri 7).
// Kayıt modunda kilitli: içerik bileşeni hiç kurulmaz, host'a çağrı gitmez; kurulu içerik de mod
// açılınca söküldüğü için durumu (ilaç adı, tutar, not) bellekte ve DOM'da kalmaz.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { TakvimListeSonucuSemasi, VadeListeSonucuSemasi } from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { zamanMetni } from '../ortak/bicim.js';
import {
  HATIRLATMA_DILIM_ETIKETLERI, HATIRLATMA_DURUM_ETIKETLERI, hatirlatmaListesiSemasi, type Hatirlatma,
} from '../ortak/hatirlatma.js';
import { ilacAcik } from '../ozellikler.js';
import { IlacPlani } from './IlacPlani.js';
import { EtkinlestirmeKarti, KayitModuKilidi } from './KisiselKart.js';
import { BugunTakvim, useDakikalikSaat } from './Kisisel/BugunTakvim.js';
import { BugunYapilacaklar } from './Kisisel/BugunYapilacaklar.js';
import { Ilanlar } from './Kisisel/Ilanlar.js';
import { KisiselAbonelikler } from './Kisisel/KisiselAbonelikler.js';
import { KisiselFinans } from './Kisisel/KisiselFinans.js';
import { Notlar } from './Kisisel/Notlar.js';
import { Takvim } from './Kisisel/Takvim.js';
import { KASA_KILITLI, KASA_KILITLI_METNI } from './Kisisel/takvimGosterim.js';
import './Kisisel/kisisel.css';
import { KISISEL_BOLUMLERI, type KisiselBolum, type KisiselIstegi } from './kisiselBolum.js';
import type { TerminalSekmesi } from './terminal/TerminalPaneli.js';

const KISISEL_KURUM = 'kisisel';

const EYLEM_ETIKETLERI: Readonly<Record<string, string>> = { aldim: 'Aldım', ertele: 'Ertele', atla: 'Atla' };

/**
 * Host'un satır için izin verdiği eylemler (`eylemler`); host bildirmemişse yalnız kaçırılan satırda "Aldım".
 * Revizyonsuz satırda eylem yok (revizyon denetimli tek işlem).
 */
export function izinliEylemler(h: Hatirlatma): string[] {
  if (h.revizyon === null) return [];
  const liste = h.eylemler ?? (h.durum === 'kacirildi' ? ['aldim'] : []);
  return liste.filter((e) => e in EYLEM_ETIKETLERI);
}

function HatirlatmaSatiri({ h, eylem }: { h: Hatirlatma; eylem?: (e: string) => void }) {
  const eylemler = eylem === undefined ? [] : izinliEylemler(h);
  return (
    <tr>
      <td>{h.dilim === null ? '—' : HATIRLATMA_DILIM_ETIKETLERI[h.dilim]}{h.zaman !== null && <span className="ipucu"> · {zamanMetni(h.zaman)}</span>}</td>
      <td>{h.ad ?? '—'}{h.doz !== null && <span className="ipucu"> · {h.doz}</span>}{h.not !== null && <div className="ipucu">{h.not}</div>}</td>
      <td>{h.durum === null ? 'Bilinmiyor' : <span className={`rozet ${h.durum === 'alindi' ? 'yesil' : h.durum === 'kacirildi' ? 'sari' : 'gri'}`}>{HATIRLATMA_DURUM_ETIKETLERI[h.durum]}</span>}</td>
      {eylem !== undefined && (
        <td>{eylemler.map((e) => <button key={e} type="button" className="ikincil kucuk" onClick={() => eylem(e)}>{EYLEM_ETIKETLERI[e]}</button>)}</td>
      )}
    </tr>
  );
}

function Hatirlatmalar({ liste, yenile }: { liste: readonly Hatirlatma[]; yenile(): void }) {
  const { istemci } = useOfis();
  const [hata, setHata] = useState<string | null>(null);
  async function yanitla(h: Hatirlatma, eylem: string) {
    if (h.revizyon === null) return;
    const s = await istemci.cagirDaralt('hatirlatma.yanitla', { id: h.id, revizyon: h.revizyon, eylem });
    if (s === null) return;
    const uygulanmadi = s.ok && typeof s.veri === 'object' && s.veri !== null && (s.veri as { uygulandi?: unknown }).uygulandi === false;
    setHata(s.ok ? (uygulanmadi ? 'Hatırlatmanın durumu değişmişti; liste yenilendi, eylemi yeniden seç.' : null) : hataMetni(s));
    yenile();
  }
  const kacirilan = liste.filter((h) => h.durum === 'kacirildi');
  const gunluk = liste.filter((h) => h.durum !== 'kacirildi');
  return (
    <section aria-label="İlaç hatırlatmaları">
      <h3>İlaç hatırlatmaları</h3>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {gunluk.length === 0 ? <p className="ipucu">Bugün ilaç hatırlatması yok.</p> : (
        <table aria-label="Bugünkü hatırlatmalar">
          <thead><tr><th>Dilim</th><th>Plan</th><th>Durum</th><th>Yanıt</th></tr></thead>
          <tbody>{gunluk.map((h) => <HatirlatmaSatiri key={h.id} h={h} eylem={(e) => void yanitla(h, e)} />)}</tbody>
        </table>
      )}
      {kacirilan.length > 0 && (
        <div className="kart" role="status" aria-label="Kaçırılan hatırlatmalar">
          <h4>Kaçırılanlar</h4>
          <p className="ipucu">{kacirilan.length} hatırlatma kaçırıldı; sessiz kart, alarm yok. "Aldım" hâlâ bildirilebilir.</p>
          <table><tbody>{kacirilan.map((h) => <HatirlatmaSatiri key={h.id} h={h} eylem={(e) => void yanitla(h, e)} />)}</tbody></table>
        </div>
      )}
    </section>
  );
}

/** Alt bölümler yalnız seçilince kurulur: seçilmeyen bölüm host'a çağrı yapmaz, DOM'da içerik tutmaz. */
function KisiselIcerik({ aktif, bolumIstegi, onTerminal }: KisiselOzellikleri) {
  const [bolum, setBolum] = useState<KisiselBolum>(bolumIstegi?.bolum ?? 'bugun');
  // Sahneden ya da paletten gelen her yeni istek (sayaç artışı) o bölümü seçer.
  useEffect(() => {
    if (bolumIstegi !== undefined) setBolum(bolumIstegi.bolum);
  }, [bolumIstegi]);
  const cubuk = useRef<HTMLDivElement>(null);
  // Sol/sağ ok, Home/End: bölüm değiştirir ve odağı o düğmeye taşır (roving tabindex).
  function tusla(e: KeyboardEvent<HTMLDivElement>) {
    const n = KISISEL_BOLUMLERI.length;
    const i = KISISEL_BOLUMLERI.findIndex((b) => b.id === bolum);
    const yeni = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    const hedef = KISISEL_BOLUMLERI[yeni];
    if (hedef === undefined) return;
    e.preventDefault();
    setBolum(hedef.id);
    cubuk.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[yeni]?.focus();
  }
  return (
    <div className="kisisel-icerik">
      <div ref={cubuk} className="kisisel-segment" role="tablist" aria-label="Kişisel bölümler" onKeyDown={tusla}>
        {KISISEL_BOLUMLERI.map((b) => (
          <button key={b.id} type="button" role="tab" aria-selected={bolum === b.id} tabIndex={bolum === b.id ? 0 : -1} onClick={() => setBolum(b.id)}>{b.ad}</button>
        ))}
      </div>
      <div className="kisisel-panel" role="tabpanel" aria-label={KISISEL_BOLUMLERI.find((b) => b.id === bolum)?.ad}>
        {bolum === 'bugun' && <BugunIcerik aktif={aktif} takvimeGit={() => setBolum('takvim')} />}
        {bolum === 'takvim' && <Takvim aktif={aktif} />}
        {bolum === 'notlar' && <Notlar aktif={aktif} />}
        {bolum === 'finans' && <KisiselFinans aktif={aktif} />}
        {bolum === 'ilan' && <Ilanlar aktif={aktif} onTerminal={onTerminal} />}
      </div>
    </div>
  );
}

function BugunIcerik({ aktif, takvimeGit }: { aktif: boolean; takvimeGit(): void }) {
  const { istemci } = useOfis();
  // Bugün ve yarının önbellek satırları (gece yarısını aşan çakışma için; kart yalnız bugünü gösterir).
  // `takvim.yenile` ya da izin isteği bu ekrandan gitmez.
  const takvim = useVeri(() => istemci.cagir('takvim.liste', { gun: 2 }, TakvimListeSonucuSemasi), 'kisisel-bugun-takvim', aktif);
  const simdi = useDakikalikSaat(aktif);
  // İlaç askıdayken (ILAC_ACIK=false) hatırlatma listesi hiç istenmez.
  const ilac = ilacAcik();
  const hat = useVeri(() => istemci.cagir('hatirlatma.liste', {}, hatirlatmaListesiSemasi), 'kisisel-hatirlatma', aktif && ilac);
  const vade = useVeri(() => istemci.cagir('vade.liste', { kurum: KISISEL_KURUM }, VadeListeSonucuSemasi), 'kisisel-vade', aktif);
  // İlaç modülü kapalı: ilaçla ilgili hiçbir şey çizilmez (ipucu, etkinleştirme kartı, plan). Kasa kilitliyse neden gösterilir.
  const ilacKapali = !ilac || hat.hataKodu === 'ilac_kapali';
  const hatKilitli = hat.hataKodu === KASA_KILITLI;
  const hata = (ilacKapali || hatKilitli ? null : hat.hata) ?? vade.hata;
  // Kişisel olmayan (iş sınıflı) kalem bu sekmeye girmez; kişisel kurumun kalemi de iş sınıfı değilse gösterilir.
  const kalemler = (vade.veri?.kalemler ?? []).filter((k) => k.kurum === KISISEL_KURUM && k.sinif !== 'is');
  return (
    <>
      <div className="sekme-basligi">
        <h2>Bugün</h2>
        <button type="button" className="ikincil" disabled={hat.yukleniyor || vade.yukleniyor} onClick={() => { takvim.yenile(); hat.yenile(); vade.yenile(); }}>Yenile</button>
      </div>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {hat.veri === null && vade.veri === null && hata === null && <p className="ipucu" role="status">Yükleniyor…</p>}
      <BugunTakvim veri={takvim.veri} hata={takvim.hata} hataKodu={takvim.hataKodu} simdi={simdi} takvimeGit={takvimeGit} yenile={takvim.yenile} />
      <BugunYapilacaklar aktif={aktif} simdi={simdi} />
      {hatKilitli && takvim.hataKodu !== KASA_KILITLI && <p role="status" className="ipucu">{KASA_KILITLI_METNI}</p>}
      {!ilacKapali && hat.veri !== null && <Hatirlatmalar liste={hat.veri} yenile={hat.yenile} />}
      {vade.veri !== null && <KisiselAbonelikler kalemler={kalemler} yenile={vade.yenile} />}
      {!ilacKapali && !hatKilitli && <IlacPlani kaydedildi={hat.yenile} />}
      {!ilacKapali && <EtkinlestirmeKarti />}
    </>
  );
}

interface KisiselOzellikleri {
  aktif: boolean;
  bolumIstegi?: KisiselIstegi | undefined;
  onTerminal?: ((s: TerminalSekmesi) => void) | undefined;
}

export function Kisisel({ aktif, bolumIstegi, onTerminal }: KisiselOzellikleri) {
  const { kayitModu } = useOfis();
  return (
    <div className="sekme-icerigi">
      {kayitModu ? <KayitModuKilidi /> : <KisiselIcerik aktif={aktif} bolumIstegi={bolumIstegi} onTerminal={onTerminal} />}
    </div>
  );
}
