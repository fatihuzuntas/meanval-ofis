// Notlar ve yapılacaklar (v4 §27.5): yerel öğeler + Google Tasks/Anımsatıcılar salt-okuma görünümü.
// Sağlık işaretli öğede "Çalışana ata" yoktur; atanmamış öğe hiçbir yere gitmez. Yalnız kayıt modu dışı içerikte kurulur.
import { useRef, useState, type FormEvent } from 'react';
import {
  NotListeSonucuSemasi, NotSilSonucuSemasi, NotYazimSonucuSemasi, type NotOgesi, type NotSinifi, type NotTuru,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { aramaAktifMi } from '../../ortak/arama.js';
import { AramaKutusu } from '../../ortak/AramaKutusu.js';
import { tarihMetni } from '../../ortak/bicim.js';
import { telegramAcik } from '../../ozellikler.js';
import { NotAtaKarti } from './NotAtaKarti.js';
import { useDakikalikSaat } from './BugunTakvim.js';
import { istanbulSaati } from './bugunYapilacakMantik.js';
import { gecikmeRozeti, notSirala, type NotSirasi } from './notSirala.js';
import { notSuz } from './kisiselArama.js';
import { istanbulGunu, KASA_KILITLI, KASA_KILITLI_METNI, NOTLAR_KAPALI_METNI } from './takvimGosterim.js';

interface Form { id: string | null; revizyon: number | null; tur: NotTuru; sinif: NotSinifi; ilkSinif: NotSinifi | null; baslik: string; govde: string; vade: string; saat: string }
const BOS: Form = { id: null, revizyon: null, tur: 'yapilacak', sinif: 'ozel', ilkSinif: null, baslik: '', govde: '', vade: '', saat: '' };

interface Islem { tamamla(o: NotOgesi): void; duzenle(o: NotOgesi): void; kopyala(o: NotOgesi): void; silIste(o: NotOgesi): void; silOnayla(o: NotOgesi): void; silVazgec(): void; ata(o: NotOgesi): void }
interface SatirOzellikleri { o: NotOgesi; islem: Islem; gun: string; saat: string; silOnayi: boolean; siliniyor: boolean }

function Satir({ o, islem, gun, saat, silOnayi, siliniyor }: SatirOzellikleri) {
  const yerel = o.kaynak === 'yerel';
  const gecikme = gecikmeRozeti(o, gun, saat);
  return (
    <li className="kart">
      <h4>{o.tur === 'not' ? 'Not' : 'Yapılacak'}
        {o.sinif === 'saglik' && <> <span className="rozet sari">Sağlık</span></>}
        {!yerel && <> <span className="rozet gri">Harici</span></>}
        {o.atandi && <> <span className="rozet">Çalışana atandı</span></>}
        {o.durum === 'tamam' && <> <span className="rozet yesil">Tamam</span></>}
        {gecikme !== null && <> <span className="rozet sari">{gecikme}</span></>}
      </h4>
      <p><strong>{o.baslik.deger}</strong></p>
      {o.govde.deger !== '' && <p>{o.govde.deger}</p>}
      {o.vade !== null && <p className="ipucu">Vade {tarihMetni(o.vade)}{o.vadeSaati !== null && ` · ${o.vadeSaati}`}</p>}
      {yerel && (
        <div className="satir-dugmeler">
          {o.tur === 'yapilacak' && <button type="button" className="ikincil kucuk" onClick={() => islem.tamamla(o)}>{o.durum === 'tamam' ? 'Yeniden aç' : 'Tamamla'}</button>}
          <button type="button" className="ikincil kucuk" onClick={() => islem.duzenle(o)}>Düzenle</button>
          <button type="button" className="ikincil kucuk" onClick={() => islem.kopyala(o)}>Kopyala</button>
          {o.atanabilir && <button type="button" className="ikincil kucuk" onClick={() => islem.ata(o)}>Çalışana ata</button>}
          {silOnayi ? (
            <>
              <button type="button" className="kucuk" disabled={siliniyor} onClick={() => islem.silOnayla(o)}>Silmeyi onayla</button>
              <button type="button" className="ikincil kucuk" disabled={siliniyor} onClick={() => islem.silVazgec()}>Vazgeç</button>
            </>
          ) : <button type="button" className="ikincil kucuk" disabled={siliniyor} onClick={() => islem.silIste(o)}>Sil</button>}
        </div>
      )}
      {!yerel && <p className="ipucu">Dış kaynaktan salt-okuma; burada değiştirilmez.</p>}
    </li>
  );
}

export function Notlar({ aktif }: { aktif: boolean }) {
  const { istemci } = useOfis();
  const [durum, setDurum] = useState<'acik' | 'tamam' | 'hepsi'>('acik');
  const liste = useVeri(() => istemci.cagir('not.liste', { durum }, NotListeSonucuSemasi), `kisisel-not-${durum}`, aktif);
  const [arama, setArama] = useState('');
  const [f, setF] = useState<Form>(BOS);
  const [hata, setHata] = useState<string | null>(null);
  const [bilgi, setBilgi] = useState<string | null>(null);
  const [atanan, setAtanan] = useState<NotOgesi | null>(null);
  const [sira, setSira] = useState<NotSirasi>('olusturma');
  // Onay, kullanıcının Sil'e bastığı andaki revizyona bağlıdır; arada değişen not silinmez.
  const [silOnay, setSilOnay] = useState<{ id: string; revizyon: number | null } | null>(null);
  const [siliniyor, setSiliniyor] = useState(false);
  const silKilidi = useRef(false);
  const simdi = useDakikalikSaat(aktif);
  const gun = istanbulGunu(simdi);
  const saat = istanbulSaati(simdi);
  const gecerli = f.baslik.trim() !== '' && (f.saat === '' || f.vade !== '');
  const dusuruyor = f.ilkSinif === 'saglik' && f.sinif === 'ozel';

  async function cagirYaz<T>(metot: string, params: unknown, sema: { safeParse(d: unknown): { success: true; data: T } | { success: false } }): Promise<T | null> {
    const s = await istemci.cagir(metot, params, sema);
    if (s === null) return null;
    if (!s.ok) { setHata(hataMetni(s)); return null; }
    setHata(null);
    return s.veri;
  }

  async function kaydet(e: FormEvent) {
    e.preventDefault();
    if (!gecerli) return;
    const p = {
      ...(f.id === null || f.revizyon === null ? {} : { id: f.id, revizyon: f.revizyon }),
      tur: f.tur, sinif: f.sinif, baslik: f.baslik.trim(), govde: f.govde,
      vade: f.vade === '' ? null : f.vade, vadeSaati: f.saat === '' ? null : f.saat, ...(dusuruyor ? { sinifiDusur: true } : {}),
    };
    if (await cagirYaz('not.kaydet', p, NotYazimSonucuSemasi) !== null) {
      setF(BOS);
      setBilgi('Kaydedildi.');
      liste.yenile();
    }
  }

  const islem = {
    async tamamla(o: NotOgesi) {
      if (o.revizyon === null) return;
      if (await cagirYaz('not.tamamla', { id: o.id, revizyon: o.revizyon, tamam: o.durum !== 'tamam' }, NotYazimSonucuSemasi) !== null) liste.yenile();
    },
    duzenle(o: NotOgesi) {
      setF({ id: o.id, revizyon: o.revizyon, tur: o.tur, sinif: o.sinif, ilkSinif: o.sinif, baslik: o.baslik.deger, govde: o.govde.deger, vade: o.vade ?? '', saat: o.vadeSaati ?? '' });
    },
    async kopyala(o: NotOgesi) {
      if (await cagirYaz('not.kopyala', { id: o.id }, NotYazimSonucuSemasi) !== null) { setBilgi('Kopyalandı (sınıf korunur).'); liste.yenile(); }
    },
    silIste(o: NotOgesi) { if (!silKilidi.current) setSilOnay({ id: o.id, revizyon: o.revizyon }); },
    silVazgec() { if (!silKilidi.current) setSilOnay(null); },
    async silOnayla(o: NotOgesi) {
      const onay = silOnay;
      if (silKilidi.current || onay?.id !== o.id) return; // süren silmede ikinci gönderim yok
      silKilidi.current = true;
      setSiliniyor(true);
      try {
        const params = onay.revizyon === null ? { id: o.id } : { id: o.id, revizyon: onay.revizyon };
        if (await cagirYaz('not.sil', params, NotSilSonucuSemasi) !== null) {
          // Silinen öğe açık formda ya da atama kartındaysa kapanır.
          setF((g) => (g.id === o.id ? BOS : g));
          setAtanan((a) => (a?.id === o.id ? null : a));
        }
        liste.yenile();
      } finally {
        silKilidi.current = false;
        setSiliniyor(false);
        setSilOnay(null);
      }
    },
    ata(o: NotOgesi) { setAtanan(o); setBilgi(null); },
  };

  const kapaliMetni = liste.hataKodu === 'notlar_kapali' ? NOTLAR_KAPALI_METNI
    : liste.hataKodu === KASA_KILITLI ? KASA_KILITLI_METNI : null;
  const kapali = kapaliMetni !== null;
  const tum = liste.veri?.ogeler ?? [];
  const aramaAcik = aramaAktifMi(arama);
  const siralanmis = durum === 'acik' ? notSirala(tum, sira) : tum;
  const gorunen = notSuz(siralanmis, arama);
  return (
    <section aria-label="Notlar ve yapılacaklar">
      <div className="sekme-basligi">
        <h2>Notlar</h2>
        <label className="satir-etiketi">Göster:
          <select value={durum} onChange={(e) => setDurum(e.target.value as typeof durum)}>
            <option value="acik">Açık</option><option value="tamam">Tamamlanan</option><option value="hepsi">Hepsi</option>
          </select>
        </label>
        {durum === 'acik' && (
          <label className="satir-etiketi">Sıra:
            <select value={sira} onChange={(e) => setSira(e.target.value as NotSirasi)}>
              <option value="olusturma">Oluşturma sırası</option><option value="vade">Vade sırası</option>
            </select>
          </label>
        )}
        <AramaKutusu deger={arama} degisti={setArama} ad="Notlarda ara" sonuc={aramaAcik ? gorunen.length : undefined} kisayol={aktif} />
      </div>
      {kapali && <p role="status" className="ipucu">{kapaliMetni}</p>}
      {!kapali && liste.hata !== null && <p role="alert" className="hata">{liste.hata}</p>}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {bilgi !== null && <p role="status" className="basari">{bilgi}</p>}
      <form className="kart" aria-label="Not formu" onSubmit={(e) => void kaydet(e)}>
        <h3>{f.id === null ? 'Yeni öğe' : 'Öğeyi düzenle'}</h3>
        <div className="composer-satir">
          <label>Tür:
            <select value={f.tur} onChange={(e) => setF({ ...f, tur: e.target.value as NotTuru })}>
              <option value="yapilacak">Yapılacak</option><option value="not">Not</option>
            </select>
          </label>
          <label>Başlık: <input value={f.baslik} maxLength={200} onChange={(e) => setF({ ...f, baslik: e.target.value })} /></label>
          <label>Vade: <input type="date" value={f.vade} onChange={(e) => setF({ ...f, vade: e.target.value, saat: e.target.value === '' ? '' : f.saat })} /></label>
          <label>Saat: <input type="time" value={f.saat} disabled={f.vade === ''} onChange={(e) => setF({ ...f, saat: e.target.value })} /></label>
        </div>
        <label>Ayrıntı: <textarea rows={2} value={f.govde} maxLength={4000} onChange={(e) => setF({ ...f, govde: e.target.value })} /></label>
        <label className="satir-etiketi">
          <input type="checkbox" checked={f.sinif === 'saglik'} onChange={(e) => setF({ ...f, sinif: e.target.checked ? 'saglik' : 'ozel' })} /> Sağlık işaretli {telegramAcik() ? "(çalışana atanamaz, başlığı Telegram'a gitmez)" : '(çalışana atanamaz)'}
        </label>
        {dusuruyor && <p role="alert" className="hata">Sağlık işaretini kaldırıyorsun; kaydedersen bu öğe atanabilir{telegramAcik() ? ' ve başlığı ayara göre Telegram özetine girebilir hâle gelir.' : ' hâle gelir.'}</p>}
        <div className="satir-dugmeler">
          <button type="submit" disabled={!gecerli}>{dusuruyor ? 'İşareti kaldır ve kaydet' : 'Kaydet'}</button>
          {f.id !== null && <button type="button" className="ikincil" onClick={() => setF(BOS)}>Vazgeç</button>}
        </div>
      </form>
      {atanan !== null && (
        <NotAtaKarti id={atanan.id} baslik={atanan.baslik.deger} kapat={() => setAtanan(null)}
          atandi={() => { setAtanan(null); setBilgi('Görev oluşturuldu. Onaylanan metin artık görev verisidir.'); liste.yenile(); }} />
      )}
      {liste.veri !== null && (tum.length === 0 ? <p className="ipucu">Öğe yok.</p> : (
        <>
          {aramaAcik && <p className="ipucu" role="status">{gorunen.length} kayıt gösteriliyor</p>}
          {gorunen.length === 0 ? <p className="ipucu">Eşleşen yok.</p> : (
            <ul className="kart-listesi">{gorunen.map((o) => <Satir key={o.id} o={o} islem={islem} gun={gun} saat={saat} silOnayi={silOnay?.id === o.id} siliniyor={siliniyor} />)}</ul>
          )}
        </>
      ))}
    </section>
  );
}

