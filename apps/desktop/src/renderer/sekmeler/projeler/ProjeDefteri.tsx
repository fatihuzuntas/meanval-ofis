// Proje defteri: üst çipler + zaman çizelgesi (otomatik ve elle satırlar) + elle girdi formu.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DefterListeSonucuSemasi, DefterSilSonucuSemasi, type DefterListeSonucu, type DefterSatiri, type SaglayiciSemasi,
} from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { AramaKutusu } from '../../ortak/AramaKutusu.js';
import { aramaAktifMi } from '../../ortak/arama.js';
import { SaglayiciLogosu, type HesapSaglayicisi } from '../../ortak/SaglayiciLogosu.js';
import { Ikon } from '../../tasarim/Ikon.js';
import { GoreliZaman, useSimdi } from '../../tasarim/zaman.js';
import { Ipucu } from '../hesaplar/Ipucu.js';
import '../hesaplar/kota.css';
import { DefterFormu } from './DefterFormu.js';
import {
  ARAYUZ_ADLARI, ASAMA_ADLARI, GOREV_ARAYUZ_ADLARI, TUR_GORUNUMU, defterHataMetni, maliyetMetni, satirOzeti, sureMetni, ustCipler,
} from './defterGorunum.js';
import './projeler.css';

type Saglayici = typeof SaglayiciSemasi._output;
const saglayiciMi = (s: string | null): s is Saglayici => s === 'claude' || s === 'codex' || s === 'agy';

function Ayrinti({ s }: { s: DefterSatiri }) {
  const i = s.icerik;
  switch (i.tur) {
    case 'gorev': {
      const parcalar = [
        i.hesapEtiket ?? i.saglayici, i.model, GOREV_ARAYUZ_ADLARI[i.arayuz], sureMetni(i.sureMs), maliyetMetni(i.maliyetUsd),
      ].filter((p): p is string => p !== null && p !== '—');
      const satirlar: [string, string][] = [
        ['Sağlayıcı', i.saglayici ?? '—'], ['Hesap', i.hesapEtiket ?? i.hesapId ?? '—'], ['Model', i.model ?? '—'],
        ['Arayüz', GOREV_ARAYUZ_ADLARI[i.arayuz]], ['Süre', sureMetni(i.sureMs)], ['Maliyet', maliyetMetni(i.maliyetUsd)],
        ['Token', i.tokenGirdi === null ? '—' : `${i.tokenGirdi} giriş / ${i.tokenCikti ?? 0} çıkış`],
        ['Koşu', String(i.kosuSayisi)], ['Oturum', i.oturumId ?? '—'], ['Durum', i.durum],
      ];
      return (
        <div className="defter-ozet">
          {saglayiciMi(i.saglayici) && <SaglayiciLogosu saglayici={i.saglayici} boyut={14} />}
          <span className="defter-parcalar">{parcalar.join(' · ')}</span>
          <Ipucu ad={`${satirOzeti(s)} · görev ayrıntıları`} tetik={<Ikon ad="soru" boyut={14} />}>
            <dl className="ipucu-liste">{satirlar.map(([k, v]) => (
              <span key={k} className="ipucu-cift"><dt>{k}</dt><dd>{v}</dd></span>
            ))}</dl>
          </Ipucu>
        </div>
      );
    }
    case 'sunucu': return <p className="defter-govde">{i.panelId} · {ASAMA_ADLARI[i.asama]}</p>;
    case 'arayuz_oturumu':
      return <p className="defter-govde">{i.saglayici} · {ARAYUZ_ADLARI[i.arayuz]}{i.hesapId === undefined ? '' : ` · ${i.hesapId}`}</p>;
    case 'domain': return <p className="defter-govde">{i.alanAdi}{i.bitis === undefined ? '' : ` · bitiş ${i.bitis}`}</p>;
    case 'odeme':
      return i.tutar === undefined ? null : <p className="defter-govde">{i.tutar} {i.paraBirimi ?? ''} {i.aciklama ?? ''}</p>;
    case 'musteri_gorusmesi': return <p className="defter-govde">{[i.kisi, i.aciklama].filter(Boolean).join(' · ')}</p>;
    case 'baslangic': return i.aciklama === undefined ? null : <p className="defter-govde">{i.aciklama}</p>;
    case 'not': return <p className="defter-govde">{i.metin}</p>;
    default: return null;
  }
}

export function ProjeDefteri({ projeId }: { projeId: string }) {
  const { istemci, kayitModu } = useOfis();
  const simdi = useSimdi();
  const [veri, setVeri] = useState<DefterListeSonucu | null>(null);
  const [satirlar, setSatirlar] = useState<DefterSatiri[]>([]);
  const [yukleniyor, setYukleniyor] = useState(!kayitModu);
  const [hata, setHata] = useState<string | null>(null);
  const [bildirim, setBildirim] = useState('');
  const [form, setForm] = useState<{ duzenle: DefterSatiri | null } | null>(null);
  const [arama, setArama] = useState('');
  // Sorgu sunucuda sayfalamadan önce uygulanır; yazarken her tuşta istek atılmaz.
  const [sorgu, setSorgu] = useState('');
  const istekNo = useRef(0);
  useEffect(() => {
    const t = setTimeout(() => setSorgu(arama.trim()), 250);
    return () => clearTimeout(t);
  }, [arama]);

  const yukle = useCallback(async (imlec?: { once: number; oncekiId?: string }) => {
    const no = ++istekNo.current;
    setYukleniyor(true);
    const s = await istemci.cagir('defter.liste', {
      projeId, ...(sorgu === '' ? {} : { sorgu }),
      ...(imlec === undefined ? {} : { once: imlec.once, ...(imlec.oncekiId === undefined ? {} : { oncekiId: imlec.oncekiId }) }),
    }, DefterListeSonucuSemasi);
    if (no !== istekNo.current) return; // eski sorgunun yanıtı yenisini ezmesin
    setYukleniyor(false);
    if (s === null) return;
    if (!s.ok) { setHata(defterHataMetni(s)); return; }
    setHata(null);
    setVeri(s.veri);
    setSatirlar(onceki => (imlec === undefined ? s.veri.satirlar : [...onceki, ...s.veri.satirlar]));
  }, [istemci, projeId, sorgu]);

  useEffect(() => { if (!kayitModu) void yukle(); }, [kayitModu, yukle]);

  if (kayitModu || veri?.gizli === true) return <p className="ipucu defter-gizli">Kayıt modunda defter gizli.</p>;

  async function sil(s: DefterSatiri) {
    const r = await istemci.cagir('defter.sil', { id: s.id, ...(s.revizyon === null ? {} : { revizyon: s.revizyon }) }, DefterSilSonucuSemasi);
    if (r === null) return;
    if (r.ok) setBildirim('Girdi silindi.');
    else { setBildirim(''); setHata(defterHataMetni(r)); }
    void yukle();
  }

  const cipler = ustCipler(satirlar, veri?.panel ?? null);
  return (
    <section className="defter" aria-label="Proje defteri">
      <ul className="t-cipler defter-cipler" aria-label="Defter özeti">
        {cipler.map(c => (
          <li key={c.anahtar} className="t-cip defter-cip" data-saglayici={c.saglayici}>
            <span className="defter-cip-etiket">{c.etiket}</span>
            {c.saglayici !== undefined && saglayiciMi(c.saglayici) && <SaglayiciLogosu saglayici={c.saglayici as HesapSaglayicisi} boyut={12} />}
            <strong title={c.deger}>{c.deger}</strong>
          </li>
        ))}
      </ul>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {bildirim !== '' && <p role="status" className="basari">{bildirim}</p>}
      {form === null
        ? <button type="button" className="kucuk" onClick={() => setForm({ duzenle: null })}>Girdi ekle</button>
        : <DefterFormu key={form.duzenle?.id ?? 'yeni'} projeId={projeId} panelOnerisi={veri?.panel?.panelId ?? null}
          duzenle={form.duzenle} kapat={() => setForm(null)} kaydedildi={() => void yukle()} />}
      {yukleniyor && satirlar.length === 0 && <p className="ipucu">Defter yükleniyor…</p>}
      <AramaKutusu deger={arama} degisti={setArama} ad="Defterde ara" kisayol={false}
        sonuc={aramaAktifMi(arama) && sorgu === arama.trim() && !yukleniyor && veri?.sonraki == null ? satirlar.length : undefined} />
      {!yukleniyor && veri !== null && satirlar.length === 0 && (
        <div className="t-bos"><p>{sorgu === '' ? 'Defterde henüz kayıt yok.' : 'Eşleşen yok'}</p></div>
      )}
      <ol className="t-adimlar defter-zaman">
        {satirlar.map(s => {
          const g = TUR_GORUNUMU[s.icerik.tur];
          return (
            <li key={s.id} className="t-adim" data-ton={g.ton}>
              <div className="t-adim-ust">
                <Ikon ad={g.ikon} boyut={14} />
                <span className="t-rozet t-rozet-kucuk" data-ton={g.ton}>{g.ad}</span>
                <span className="t-adim-baslik">{satirOzeti(s)}</span>
                <span className="defter-zaman-metin"><GoreliZaman ms={s.zaman} simdi={simdi} /></span>
                {s.kaynak === 'elle' && <span className="defter-eylemler">
                  <button type="button" className="kucuk ikincil" aria-label={`${satirOzeti(s)} · düzenle`}
                    onClick={() => setForm({ duzenle: s })}>Düzenle</button>
                  <button type="button" className="kucuk ikincil" aria-label={`${satirOzeti(s)} · sil`}
                    onClick={() => void sil(s)}>Sil</button>
                </span>}
              </div>
              <Ayrinti s={s} />
            </li>
          );
        })}
      </ol>
      {veri?.sonraki != null && <button type="button" className="ikincil kucuk" disabled={yukleniyor}
        onClick={() => void yukle({ once: veri.sonraki ?? 0, ...(veri.sonrakiId == null ? {} : { oncekiId: veri.sonrakiId }) })}>Daha fazla</button>}
    </section>
  );
}
