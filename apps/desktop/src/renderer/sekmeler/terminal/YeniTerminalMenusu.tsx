// Terminal görünümünün "+" menüsü: hedef (proje ya da kişisel konu) + "Claude terminali" / "Kabuk (zsh)".
// Claude yolu soru göndermez: terminal.secim (sıfır token) → terminal.baslat; aynı kökte canlı terminal varsa ona geçilir.
import { useRef, useState } from 'react';
import {
  ProjePanoSonucuSemasi, TerminalBaslatSonucuSemasi, TerminalKabukBaslatSonucuSemasi, TerminalListeSonucuSemasi,
  TerminalSecimSonucuSemasi, type TerminalHedef,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni, type RpcIstemcisi } from '../../durum/istemci.js';
import type { TerminalSekmesi } from './TerminalPaneli.js';
import type { KabukSekmesi } from './kabukSekmeleri.js';
import { grupAnahtari } from './terminalGruplari.js';
import { kapisiz, kaynakOnayiParam, useBellekOnayi, type KaynakKapisi } from './bellekOnayi.js';
import './terminalGorunumu.css';

const KONU_DESENI = /^[A-Za-z0-9_-]{1,120}$/;

export type YeniAcilan =
  | { tur: 'claude'; sekme: TerminalSekmesi }
  | { tur: 'kabuk'; sekme: KabukSekmesi };

/** `null`: yanıt eski kayıt modu revizyonundandı, yok sayılır. */
export type AcmaSonucu = ({ ok: true } & YeniAcilan) | { ok: false; hata: string } | null;

export const CLAUDE_BASLIGI = 'Claude';
export const KABUK_BASLIGI = 'zsh';

/** Boş (soru göndermeyen) Claude terminali; `oturum_mesgul` ise o kökteki canlı terminale geçilir. Bellek kritikse `kapi` sorar. */
export async function claudeTerminaliAc(istemci: RpcIstemcisi, hedef: TerminalHedef, kapi: KaynakKapisi = kapisiz): Promise<AcmaSonucu> {
  const secim = await istemci.cagir('terminal.secim',
    hedef.tur === 'proje' ? { projeId: hedef.projeId } : { kisiselKonu: hedef.konu }, TerminalSecimSonucuSemasi);
  if (secim === null) return null;
  if (!secim.ok) return { ok: false, hata: hataMetni(secim) };
  const { hedef: h, hesapId } = secim.veri;
  if (h.tur === 'yeni_proje') return { ok: false, hata: 'Hedef geçersiz.' };
  const b = await kapi((onay) => istemci.cagir('terminal.baslat', { hedef: h, hesapId, ...kaynakOnayiParam(onay) }, TerminalBaslatSonucuSemasi));
  if (b === null) return null;
  if (b.ok) {
    return { ok: true, tur: 'claude', sekme: { termId: b.veri.termId, sessionId: b.veri.sessionId, hedef: h, hesapId, baslik: CLAUDE_BASLIGI, uzaktan: b.veri.uzaktan === true } };
  }
  if (b.kod !== 'oturum_mesgul') return { ok: false, hata: hataMetni(b) };
  const l = await istemci.cagir('terminal.liste', {}, TerminalListeSonucuSemasi);
  if (l === null) return null;
  const canli = l.ok ? l.veri.oturumlar
    .filter((o) => o.durum === 'canli' && grupAnahtari(o.hedef) === grupAnahtari(h))
    .sort((x, y) => y.sonEtkinlik - x.sonEtkinlik)[0] : undefined;
  if (canli === undefined) return { ok: false, hata: hataMetni(b) };
  return { ok: true, tur: 'claude', sekme: { termId: canli.termId, sessionId: canli.sessionId, hedef: canli.hedef, hesapId: canli.hesapId, baslik: CLAUDE_BASLIGI, uzaktan: canli.uzaktan === true } };
}

export async function kabukAc(istemci: RpcIstemcisi, hedef: TerminalHedef, kapi: KaynakKapisi = kapisiz): Promise<AcmaSonucu> {
  const s = await kapi((onay) => istemci.cagir('terminal.kabukBaslat', { hedef, ...kaynakOnayiParam(onay) }, TerminalKabukBaslatSonucuSemasi));
  if (s === null) return null;
  if (!s.ok) return { ok: false, hata: hataMetni(s) };
  return { ok: true, tur: 'kabuk', sekme: { termId: s.veri.termId, hedef, baslik: KABUK_BASLIGI } };
}

export interface YeniTerminalMenusuOzellikleri {
  /** Kayıt modu ya da açma sürerken menü kapalı. */
  kapali: boolean;
  /** Açık grubun hedefi: menü onunla açılır. */
  varsayilan: TerminalHedef | null;
  acildi(a: YeniAcilan): void;
  hata(mesaj: string | null): void;
  /** Dışarıdan açma işi sürerken (otomatik açılış) menü de kapanır. */
  mesgul?: boolean;
}

export function YeniTerminalMenusu({ kapali, varsayilan, acildi, hata, mesgul: disMesgul = false }: YeniTerminalMenusuOzellikleri) {
  const { istemci } = useOfis();
  // Bellek kritikse onay menünün içinde sorulur.
  const { kapili: kapi, kutu: onayKutusu } = useBellekOnayi();
  const panel = useRef<HTMLDivElement>(null);
  const [acik, setAcik] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const [deger, setDeger] = useState<string | null>(null);
  const [konu, setKonu] = useState<string | null>(null);
  const pano = useVeri(() => istemci.cagir('proje.pano', {}, ProjePanoSonucuSemasi), 'terminal.yeni.pano', !kapali);
  const projeler = kapali || pano.veri?.gizli === true ? [] : (pano.veri?.projeler ?? []).filter((p) => p.yerel);

  // Seçim verilmediyse açık grubun hedefi (kişisel konu dahil).
  const varsayilanDeger = varsayilan === null ? '' : varsayilan.tur === 'kisisel' ? 'kisisel' : varsayilan.projeId;
  const secili = deger ?? varsayilanDeger;
  const konuMetni = konu ?? (varsayilan?.tur === 'kisisel' ? varsayilan.konu : '');
  const konuGecersiz = secili === 'kisisel' && !KONU_DESENI.test(konuMetni.trim());
  const proje = projeler.find((p) => p.id === secili);
  const hedef: TerminalHedef | null = secili === 'kisisel'
    ? (konuGecersiz ? null : { tur: 'kisisel', konu: konuMetni.trim() })
    : proje !== undefined ? { tur: 'proje', projeId: proje.id, ad: proje.ad }
      : varsayilan?.tur === 'proje' && varsayilan.projeId === secili ? varsayilan : null;
  const pasif = kapali || disMesgul || mesgul;

  function kapat() {
    const p = panel.current;
    if (p !== null && typeof p.hidePopover === 'function' && p.matches(':popover-open')) p.hidePopover();
  }

  async function ac(tur: 'claude' | 'kabuk') {
    if (hedef === null || pasif) return;
    setMesgul(true);
    hata(null);
    const s = await (tur === 'claude' ? claudeTerminaliAc(istemci, hedef, kapi) : kabukAc(istemci, hedef, kapi));
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      hata(s.hata);
      return;
    }
    kapat();
    acildi(s);
  }

  return (
    <div className="trm-yeni">
      <button type="button" className="ikincil trm-yeni-dugme" aria-label="Yeni terminal" title="Yeni terminal"
        aria-haspopup="true" aria-expanded={acik} disabled={kapali}
        onClick={() => { const p = panel.current; if (p !== null && typeof p.togglePopover === 'function') p.togglePopover(); }}>+</button>
      <div ref={panel} popover="auto" className="trm-yeni-panel" aria-label="Yeni terminal"
        onToggle={(e) => setAcik(e.newState === 'open')}>
        {!kapali && (
          <>
          <label className="trm-yeni-alan">
            <span className="cmp-etiket">Hedef</span>
            <select aria-label="Yeni terminal hedefi" value={secili} onChange={(e) => setDeger(e.target.value)}>
              {secili === '' && <option value="">Hedef seç</option>}
              {varsayilan?.tur === 'proje' && proje === undefined && <option value={varsayilan.projeId}>{varsayilan.ad}</option>}
              {projeler.map((p) => <option key={p.id} value={p.id}>{p.ad}</option>)}
              <option value="kisisel">Kişisel konu…</option>
            </select>
          </label>
          {secili === 'kisisel' && (
            <label className="trm-yeni-alan">
              <span className="cmp-etiket">Konu</span>
              <input aria-label="Kişisel konu" value={konuMetni} placeholder="genel" aria-invalid={konuMetni.trim() !== '' && konuGecersiz}
                onChange={(e) => setKonu(e.target.value)} />
            </label>
          )}
          {secili === 'kisisel' && konuMetni.trim() !== '' && konuGecersiz && <span className="ipucu" role="status">Yalnız harf, rakam, - ve _</span>}
          <div className="trm-yeni-eylemler">
            <button type="button" className="ikincil" disabled={pasif || hedef === null} onClick={() => void ac('claude')}>Claude terminali</button>
            <button type="button" className="ikincil" disabled={pasif || hedef === null} onClick={() => void ac('kabuk')}>Kabuk (zsh)</button>
          </div>
          {onayKutusu}
          </>
        )}
      </div>
    </div>
  );
}
