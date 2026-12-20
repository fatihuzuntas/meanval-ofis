// Projenin Coolify paneli seçimi: sağlık/deploy kartını ve görevlerdeki Coolify MCP'sini belirler.
import { useState } from 'react';
import { KurumYazimSonucuSemasi } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import './projeler.css';

const ACIKLAMA = 'Bu projedeki Claude görevleri seçilen panelin Coolify araçlarını otomatik alır (Codex ve agy kendi tanımlarını kullanır).';
const HATA_METINLERI: Readonly<Record<string, string>> = {
  panel_yok: 'Panel bu projenin kurumunda tanımlı değil.',
  proje_yok: 'Proje bulunamadı.',
  config_yok: 'ofis.yaml bulunamadı.',
  yaml_yazilamadi: 'Coolify paneli kaydedilemedi.',
};

export function CoolifyBagiSatiri({ projeId, ad, panel, secenekler, uygulamaVar, uygulamaAd, yenile }: {
  projeId: string;
  ad: string;
  panel: string | null | undefined;
  secenekler: readonly string[] | undefined;
  /** Projede bağlı Coolify uygulaması var mı (panel değişince ayrılır). */
  uygulamaVar?: boolean | undefined;
  uygulamaAd?: string | null | undefined;
  yenile(): void;
}) {
  const { istemci, kayitModu } = useOfis();
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [bekleyen, setBekleyen] = useState<string | null>(null);
  if (kayitModu || (panel === undefined && secenekler === undefined)) return null;

  const liste = secenekler ?? [];
  // Mevcut bağ listede yoksa da seçilebilir görünsün (bağ kurumdan çıkmış olabilir).
  const tumu = panel !== null && panel !== undefined && !liste.includes(panel) ? [panel, ...liste] : liste;
  const kimlik = `coolify-${projeId}`;

  const secildi = (deger: string) => {
    if (mesgul || deger === (panel ?? '')) return;
    if (uygulamaVar === true) { setBekleyen(deger); return; }
    void ata(deger);
  };

  async function ata(deger: string) {
    if (mesgul) return;
    setBekleyen(null);
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('proje.coolifyAta',
      { projeId, panelId: deger === '' ? null : deger }, KurumYazimSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) { setHata(HATA_METINLERI[s.kod] ?? hataMetni(s)); return; }
    yenile();
  }

  if (tumu.length === 0) {
    return <p className="ipucu coolify-ipucu">Bu kurum için Coolify paneli yok — Bağlantılar'dan ekleyin.</p>;
  }
  return (
    <div className="coolify-satiri" title={ACIKLAMA}>
      <label htmlFor={`${kimlik}-panel`}>Coolify paneli</label>
      <select id={`${kimlik}-panel`} value={panel ?? ''} disabled={mesgul} aria-label={`${ad} · Coolify paneli`}
        aria-describedby={`${kimlik}-aciklama`} onChange={e => secildi(e.target.value)}>
        <option value="">Bağlı değil</option>
        {tumu.map(p => <option key={p} value={p}>{liste.includes(p) ? p : `${p} (bu kurumda değil — etkisiz)`}</option>)}
      </select>
      <span id={`${kimlik}-aciklama`} className="ipucu">{ACIKLAMA}</span>
      {bekleyen !== null && <div className="coolify-onay" role="group" aria-label="Coolify panel değişikliği onayı">
        <p>Bu değişiklik bağlı Coolify uygulamasını{uygulamaAd ? ` (${uygulamaAd})` : ''} projeden ayırır. Devam?</p>
        <div className="defter-form-eylem">
          <button type="button" className="kucuk" disabled={mesgul} onClick={() => void ata(bekleyen)}>Onayla</button>
          <button type="button" className="kucuk ikincil" disabled={mesgul} onClick={() => setBekleyen(null)}>Vazgeç</button>
        </div>
      </div>}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
    </div>
  );
}
