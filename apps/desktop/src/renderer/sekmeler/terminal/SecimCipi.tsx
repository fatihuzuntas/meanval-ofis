// Soru kutusunun altındaki terminal hedef çipi: "<proje> · <hesap> · değiştir". terminal.secim sonucunu gösterir;
// elle seçim (proje, kişisel konu, Claude hesabı) sıfır token; GM önerisi gerekçesiyle görünür, ikinci Enter açar.
// GM `yeni_proje` önerirse "Yeni proje: <ad> · <klasör>" çipi ve aynı ekranda onay kartı (proje.yeniOner → proje.yeniKarar).
// Seçim durumu ve açılış çağrıları `terminalSecimi.ts` (`useTerminalSecimi`); bellek kritik onayı burada çizilir.
import { useState } from 'react';
import { HesapKayitListesiSonucuSemasi } from '@ofis/contracts';
import type { RpcIstemcisi } from '../../durum/istemci.js';
import { hedefAdi, type TerminalSekmesi } from './TerminalPaneli.js';
import { YeniProjeOnayKarti } from './YeniProjeOnayKarti.js';
import { KONU_DESENI, type TerminalSecimi } from './terminalSecimi.js';

export { useTerminalSecimi, type AcmaSecenekleri, type ElleHedef, type TerminalSecimi } from './terminalSecimi.js';

export interface SecimCipiOzellikleri {
  t: TerminalSecimi;
  istemci: RpcIstemcisi;
  soru: string;
  projeler: readonly { id: string; ad: string }[];
  kayitModu?: boolean | undefined;
  ekler?: readonly string[] | undefined;
  onTerminal?: ((s: TerminalSekmesi) => void) | undefined;
}

export function SecimCipi({ t, istemci, soru, projeler, kayitModu = false, ekler, onTerminal }: SecimCipiOzellikleri) {
  const [duzenle, setDuzenle] = useState(false);
  const [hesaplar, setHesaplar] = useState<readonly { id: string; ad: string }[] | null>(null);
  const [konu, setKonu] = useState('');
  const [konuAcik, setKonuAcik] = useState(false);
  const s = t.secim;
  const yeniHedef = s?.hedef.tur === 'yeni_proje' ? s.hedef : null;
  const hedefMetni = yeniHedef !== null ? `Yeni proje: ${yeniHedef.ad} · ${yeniHedef.klasorYolu}`
    : s !== null && s.hedef.tur !== 'yeni_proje' ? hedefAdi(s.hedef)
      : t.elle === null ? 'Genel müdür seçecek' : t.elle.tur === 'proje' ? t.elle.ad : `Kişisel: ${t.elle.konu}`;

  async function duzenleAc() {
    setDuzenle((d) => !d);
    if (hesaplar !== null) return;
    const h = await istemci.cagir('hesap.liste', {}, HesapKayitListesiSonucuSemasi);
    if (h === null || !h.ok) return;
    setHesaplar(h.veri.hesaplar.filter((x) => x.saglayici === 'claude').map((x) => ({ id: x.hesapId, ad: x.etiket ?? x.hesapId })));
  }

  function hedefSecildi(deger: string) {
    if (deger === 'kisisel') {
      setKonuAcik(true);
      return;
    }
    setKonuAcik(false);
    const p = projeler.find((x) => x.id === deger);
    void t.degistir(p === undefined ? null : { tur: 'proje', projeId: p.id, ad: p.ad }, t.elleHesap, soru);
  }

  function konuUygula() {
    const k = konu.trim();
    if (!KONU_DESENI.test(k)) return;
    setKonuAcik(false);
    void t.degistir({ tur: 'kisisel', konu: k }, t.elleHesap, soru);
  }

  async function kisiselAcTiklandi() {
    const sekme = await t.kisiselAc(soru, { ekler });
    if (sekme !== null) onTerminal?.(sekme);
  }

  async function kararTiklandi(karar: 'onayla' | 'reddet', kisiselKonuAc = false) {
    const sekme = await t.yeniProjeKarar(soru, karar, kisiselKonuAc, ekler);
    if (sekme !== null) onTerminal?.(sekme);
  }

  const seciliHedef = t.elle?.tur === 'proje' ? t.elle.projeId
    : s?.hedef.tur === 'proje' ? s.hedef.projeId
      : (t.elle?.tur === 'kisisel' || s?.hedef.tur === 'kisisel') ? 'kisisel' : '';
  const konuGecersiz = konu.trim() !== '' && !KONU_DESENI.test(konu.trim());
  return (
    <div className="trm-cip-alani">
      <div className="trm-cip" role="group" aria-label="Terminal hedefi">
        <span className="trm-cip-hedef">{hedefMetni}</span>
        {s !== null && <span className="trm-cip-hesap"> · {s.hesapAd}</span>}
        {s?.hassasiyet === 'ozel' && <span className="rozet trm-ozel" title="Özel iş: sahne ve Cep ayrıntı görmez">Özel</span>}
        {yeniHedef?.klasorBosDegil === true && <span className="rozet sari trm-ozel">Klasör var, içine açılacak</span>}
        <span aria-hidden="true"> · </span>
        <button type="button" className="trm-cip-degistir" aria-expanded={duzenle} onClick={() => void duzenleAc()}>değiştir</button>
        {t.mesgul && <span className="ipucu" role="status"> · seçiliyor…</span>}
      </div>
      {yeniHedef !== null && t.yeniOnay === null && (
        <div className="trm-yeni-eylem">
          <p className="trm-gerekce">Genel müdür yeni proje önerdi{s?.gerekce === undefined ? '' : `: ${s.gerekce}`}</p>
          <div className="satir-dugmeler">
            <button type="button" className="kucuk birincil" disabled={t.mesgul || kayitModu}
              onClick={() => void t.yeniProjeOner(soru, { ekler })}>Projeyi oluştur ve aç</button>
            <button type="button" className="ikincil kucuk" disabled={t.mesgul || kayitModu}
              onClick={() => void kisiselAcTiklandi()}>Kişisel konu olarak aç</button>
          </div>
        </div>
      )}
      {t.yeniOnay !== null && (
        <YeniProjeOnayKarti
          onizleme={t.yeniOnay}
          mesgul={t.mesgul}
          kayitModu={kayitModu}
          onOnayla={() => void kararTiklandi('onayla')}
          onKisiselAc={() => void kararTiklandi('reddet', true)}
          onReddet={() => void kararTiklandi('reddet')}
        />
      )}
      {s?.guven === 'gm' && yeniHedef === null && (
        <p className="trm-gerekce">Genel müdür seçti{s.gerekce === undefined ? '' : `: ${s.gerekce}`} · Enter ile aç</p>
      )}
      {t.bellekKutusu}
      {t.uyari !== null && <p className="uyari-kutusu" role="status">{t.uyari}</p>}
      {t.hata !== null && <p className="hata" role="alert">{t.hata}</p>}
      {duzenle && (
        <div className="trm-cip-duzen">
          <label>
            <span className="cmp-etiket" aria-hidden="true">Hedef</span>
            <select aria-label="Terminal hedefi seç" value={konuAcik ? 'kisisel' : seciliHedef} onChange={(e) => hedefSecildi(e.target.value)}>
              <option value="">Genel müdür seçsin</option>
              {projeler.map((p) => <option key={p.id} value={p.id}>{p.ad}</option>)}
              <option value="kisisel">Kişisel konu…</option>
            </select>
          </label>
          {konuAcik && (
            <label>
              <span className="cmp-etiket" aria-hidden="true">Konu</span>
              <input aria-label="Kişisel konu" value={konu} placeholder="is-basvurusu" aria-invalid={konuGecersiz}
                onChange={(e) => setKonu(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); konuUygula(); } }} onBlur={konuUygula} />
            </label>
          )}
          {konuGecersiz && <span className="ipucu" role="status">Yalnız harf, rakam, - ve _</span>}
          <label>
            <span className="cmp-etiket" aria-hidden="true">Hesap</span>
            <select aria-label="Claude hesabı" value={t.elleHesap ?? ''} onChange={(e) => void t.degistir('koru', e.target.value === '' ? null : e.target.value, soru)}>
              <option value="">Otomatik{s !== null && t.elleHesap === null ? ` (${s.hesapAd})` : ''}</option>
              {(hesaplar ?? []).map((h) => <option key={h.id} value={h.id}>{h.ad}</option>)}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
