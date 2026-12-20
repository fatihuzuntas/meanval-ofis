// Elle defter girdisi: tür seçimi + tarih/saat + başlık + türe özel alanlar. Düzenlemede revizyon gönderilir.
import { useEffect, useState } from 'react';
import {
  DefterKaydetSonucuSemasi, HesapKayitListesiSonucuSemasi, OrtamYenileSonucuSemasi, SAGLAYICILAR,
  type DefterArayuzu, type DefterElleTuru, type DefterSatiri,
} from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import {
  ARAYUZ_ADLARI, ASAMA_ADLARI, ELLE_TURLERI, TUR_GORUNUMU, bosForm, defterHataMetni, girdiKur, satirdanForm, type FormDegerleri,
} from './defterGorunum.js';
import './projeler.css';

interface Secenek { id: string; ad: string }

export function DefterFormu({ projeId, panelOnerisi, duzenle, kapat, kaydedildi }: {
  projeId: string;
  panelOnerisi: string | null;
  duzenle: DefterSatiri | null;
  kapat(): void;
  /** Başarıdan ya da `revizyon_degisti` hatasından sonra liste yenilensin. */
  kaydedildi(): void;
}) {
  const { istemci } = useOfis();
  const [f, setF] = useState<FormDegerleri>(() => {
    if (duzenle !== null) return satirdanForm(duzenle);
    const b = bosForm('not');
    b.panelId = panelOnerisi ?? '';
    return b;
  });
  const [paneller, setPaneller] = useState<Secenek[] | null>(null);
  const [hesaplar, setHesaplar] = useState<Secenek[]>([]);
  const [hata, setHata] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const guncelle = (p: Partial<FormDegerleri>) => setF(o => ({ ...o, ...p }));

  // Panel ve hesap listeleri yardımcıdır: alınamazsa serbest metin alanına düşülür.
  useEffect(() => {
    if (f.tur !== 'sunucu' || paneller !== null) return;
    let iptal = false;
    void istemci.cagir('ortam.yenile', {}, OrtamYenileSonucuSemasi).then(s => {
      if (iptal || s === null || !s.ok) return;
      setPaneller(s.veri.coolify.map(p => ({ id: p.panelId, ad: p.panelId })));
    });
    return () => { iptal = true; };
  }, [f.tur, istemci, paneller]);
  useEffect(() => {
    if (f.tur !== 'arayuz_oturumu' || hesaplar.length > 0) return;
    let iptal = false;
    void istemci.cagir('hesap.liste', {}, HesapKayitListesiSonucuSemasi).then(s => {
      if (iptal || s === null || !s.ok) return;
      setHesaplar(s.veri.hesaplar.map(h => ({ id: h.hesapId, ad: `${h.etiket ?? h.hesapId} · ${h.saglayici}` })));
    });
    return () => { iptal = true; };
  }, [f.tur, istemci, hesaplar.length]);

  async function gonder(e: React.FormEvent) {
    e.preventDefault();
    if (mesgul) return;
    const k = girdiKur(f);
    const zaman = Date.parse(f.zaman);
    if ('hata' in k) { setHata(k.hata); return; }
    if (!Number.isFinite(zaman)) { setHata('Tarih ve saat geçersiz.'); return; }
    setMesgul(true);
    setHata(null);
    const baslik = f.baslik.trim() === '' ? TUR_GORUNUMU[f.tur].ad : f.baslik.trim();
    const s = await istemci.cagir('defter.kaydet', {
      ...(duzenle === null ? {} : { id: duzenle.id, revizyon: duzenle.revizyon ?? 1 }),
      projeId, zaman, baslik, girdi: k.girdi,
    }, DefterKaydetSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (s.ok) { kaydedildi(); kapat(); return; }
    setHata(defterHataMetni(s));
    if (s.kod === 'revizyon_degisti') kaydedildi();
  }

  const kimlik = `defter-form-${projeId}-${duzenle?.id ?? 'yeni'}`;
  const id = (a: string) => `${kimlik}-${a}`;
  return (
    <form className="defter-form" onSubmit={e => void gonder(e)} aria-label={duzenle === null ? 'Yeni defter girdisi' : 'Defter girdisini düzenle'}>
      <div className="defter-form-satir">
        <div>
          <label htmlFor={id('tur')}>Tür</label>
          <select id={id('tur')} value={f.tur} disabled={duzenle !== null}
            onChange={e => guncelle({ tur: e.target.value as DefterElleTuru })}>
            {ELLE_TURLERI.map(t => <option key={t} value={t}>{TUR_GORUNUMU[t].ad}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={id('zaman')}>Tarih ve saat</label>
          <input id={id('zaman')} type="datetime-local" value={f.zaman} onChange={e => guncelle({ zaman: e.target.value })} required />
        </div>
      </div>
      <label htmlFor={id('baslik')}>Başlık</label>
      <input id={id('baslik')} value={f.baslik} maxLength={200} placeholder={TUR_GORUNUMU[f.tur].ad}
        onChange={e => guncelle({ baslik: e.target.value })} />
      {(f.tur === 'baslangic' || f.tur === 'musteri_gorusmesi' || f.tur === 'odeme') && <>
        {f.tur === 'musteri_gorusmesi' && <>
          <label htmlFor={id('kisi')}>Kişi</label>
          <input id={id('kisi')} value={f.kisi} maxLength={200} onChange={e => guncelle({ kisi: e.target.value })} />
        </>}
        {f.tur === 'odeme' && <div className="defter-form-satir">
          <div>
            <label htmlFor={id('tutar')}>Tutar</label>
            <input id={id('tutar')} inputMode="decimal" value={f.tutar} onChange={e => guncelle({ tutar: e.target.value })} />
          </div>
          <div>
            <label htmlFor={id('para')}>Para birimi</label>
            <select id={id('para')} value={f.paraBirimi} onChange={e => guncelle({ paraBirimi: e.target.value })}>
              {['TRY', 'USD', 'EUR'].map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
        </div>}
        <label htmlFor={id('aciklama')}>Açıklama</label>
        <textarea id={id('aciklama')} rows={2} maxLength={2000} value={f.aciklama} onChange={e => guncelle({ aciklama: e.target.value })} />
      </>}
      {f.tur === 'domain' && <div className="defter-form-satir">
        <div>
          <label htmlFor={id('alan')}>Alan adı</label>
          <input id={id('alan')} value={f.alanAdi} maxLength={200} placeholder="ornek.com" onChange={e => guncelle({ alanAdi: e.target.value })} />
        </div>
        <div>
          <label htmlFor={id('bitis')}>Bitiş tarihi</label>
          <input id={id('bitis')} type="date" value={f.bitis} onChange={e => guncelle({ bitis: e.target.value })} />
        </div>
      </div>}
      {f.tur === 'sunucu' && <div className="defter-form-satir">
        <div>
          <label htmlFor={id('panel')}>Coolify paneli</label>
          {paneller !== null && paneller.length > 0
            ? <select id={id('panel')} value={f.panelId} onChange={e => guncelle({ panelId: e.target.value })}>
              <option value="">Seçin…</option>
              {paneller.map(p => <option key={p.id} value={p.id}>{p.ad}</option>)}
              {f.panelId !== '' && !paneller.some(p => p.id === f.panelId) && <option value={f.panelId}>{f.panelId}</option>}
            </select>
            : <input id={id('panel')} value={f.panelId} maxLength={200} placeholder="panel kimliği" onChange={e => guncelle({ panelId: e.target.value })} />}
        </div>
        <div>
          <label htmlFor={id('asama')}>Aşama</label>
          <select id={id('asama')} value={f.asama} onChange={e => guncelle({ asama: e.target.value === 'yayinda' ? 'yayinda' : 'planlandi' })}>
            {(Object.keys(ASAMA_ADLARI) as (keyof typeof ASAMA_ADLARI)[]).map(a => <option key={a} value={a}>{ASAMA_ADLARI[a]}</option>)}
          </select>
        </div>
      </div>}
      {f.tur === 'arayuz_oturumu' && <>
        <div className="defter-form-satir">
          <div>
            <label htmlFor={id('saglayici')}>Sağlayıcı</label>
            <select id={id('saglayici')} value={f.saglayici}
              onChange={e => guncelle({ saglayici: SAGLAYICILAR.find(s => s === e.target.value) ?? 'claude' })}>
              {SAGLAYICILAR.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={id('hesap')}>Hesap</label>
            {hesaplar.length > 0
              ? <select id={id('hesap')} value={f.hesapId} onChange={e => guncelle({ hesapId: e.target.value })}>
                <option value="">Belirtme</option>
                {hesaplar.map(h => <option key={h.id} value={h.id}>{h.ad}</option>)}
              </select>
              : <input id={id('hesap')} value={f.hesapId} maxLength={200} placeholder="hesap kimliği (isteğe bağlı)"
                onChange={e => guncelle({ hesapId: e.target.value })} />}
          </div>
        </div>
        <label htmlFor={id('arayuz')}>Arayüz</label>
        <select id={id('arayuz')} value={f.arayuz} onChange={e => guncelle({ arayuz: e.target.value as DefterArayuzu })}>
          {(Object.keys(ARAYUZ_ADLARI) as DefterArayuzu[]).map(a => <option key={a} value={a}>{ARAYUZ_ADLARI[a]}</option>)}
        </select>
        <label htmlFor={id('konu')}>Konu</label>
        <input id={id('konu')} value={f.konu} maxLength={200} onChange={e => guncelle({ konu: e.target.value })} />
      </>}
      {f.tur === 'not' && <>
        <label htmlFor={id('metin')}>Not</label>
        <textarea id={id('metin')} rows={3} maxLength={2000} value={f.metin} onChange={e => guncelle({ metin: e.target.value })} />
      </>}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      <div className="defter-form-eylem">
        <button type="submit" disabled={mesgul}>{mesgul ? 'Kaydediliyor…' : 'Kaydet'}</button>
        <button type="button" className="ikincil" onClick={kapat}>Vazgeç</button>
      </div>
    </form>
  );
}
