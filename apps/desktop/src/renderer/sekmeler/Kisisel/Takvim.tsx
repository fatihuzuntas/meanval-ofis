// Takvim görünümü (v4 §27.3, MK1 host): Mac Takvim öncelikli, Google yedek. Başlıklar sınıflı alandan gelir;
// kayıt modunda Kişisel sekmesi hiç kurulmadığı için başlık DOM'da bulunmaz. Telegram görünümü kaynak başına seçilir.
import { useEffect, useState } from 'react';
import {
  GoogleBaglanSonucuSemasi, GoogleKaldirSonucuSemasi, TakvimIzinIsteSonucuSemasi, TakvimKaynakAyarlaSonucuSemasi,
  TakvimListeSonucuSemasi, TakvimYenileSonucuSemasi, type TakvimListeSonucu, type TakvimTelegramGorunumu,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { tarihMetni, zamanMetni } from '../../ortak/bicim.js';
import { telegramAcik } from '../../ozellikler.js';
import {
  cakisanOlaylar, GOOGLE_ISTEMCI_YOK_METNI, gunlereAyir, haftaGorevleri, gorevleriSirala, gorevYazilabilirMi, IZIN_METINLERI, izinGerekliMi, KASA_KILITLI, KASA_KILITLI_METNI, olaySaati,
  ROZET_METINLERI, TAKVIM_KAPALI_METNI, yazilabilirKaynaklar,
} from './takvimGosterim.js';
import { useDakikalikSaat } from './BugunTakvim.js';
import { GorevEkle } from './GorevEkle.js';
import { GorevHataKutusu, GorevSatiri } from './GorevSatiri.js';
import { useGorevYazim } from './useGorevYazim.js';

type Kaynak = TakvimListeSonucu['kaynaklar'][number];
const GORUNUM_ETIKETLERI: Readonly<Record<TakvimTelegramGorunumu, string>> = { sayi: 'Yalnız sayı', saat: 'Yalnız saat', baslik: 'Saat + başlık' };

function KaynakSatiri({ k, degisti, hata }: { k: Kaynak; degisti(): void; hata(m: string | null): void }) {
  const { istemci } = useOfis();
  async function ayarla(sinif: Kaynak['sinif'], gorunum: TakvimTelegramGorunumu) {
    // Sağlık kaynağında başlık görünümü host şemasıyla da reddedilir; burada hiç sunulmaz.
    const s = await istemci.cagir('takvim.kaynakAyarla',
      { id: k.id, sinif, telegramGorunumu: sinif === 'saglik' && gorunum === 'baslik' ? 'saat' : gorunum, mantiksalId: k.mantiksalId },
      TakvimKaynakAyarlaSonucuSemasi);
    if (s === null) return;
    hata(s.ok ? null : hataMetni(s));
    degisti();
  }
  return (
    <tr>
      <td>{k.ad.deger}{!k.kullaniliyor && <span className="ipucu"> · yedek, kullanılmıyor</span>}</td>
      <td>{k.tur === 'eventkit' ? 'Mac' : 'Google'} · {k.icerik === 'takvim' ? 'takvim' : 'görev'}</td>
      <td>{k.durum === 'tamam' ? <span className="rozet yesil">Tamam</span> : <span className="rozet sari">{IZIN_METINLERI[k.durum] ?? k.durum}</span>}</td>
      <td>
        <label className="satir-etiketi">
          <input type="checkbox" checked={k.sinif === 'saglik'} onChange={(e) => void ayarla(e.target.checked ? 'saglik' : 'ozel', k.telegramGorunumu)} />
          Sağlık
        </label>
      </td>
      {telegramAcik() && <td>
        <select aria-label={`${k.ad.deger} · Telegram görünümü`} value={k.telegramGorunumu}
          onChange={(e) => void ayarla(k.sinif, e.target.value as TakvimTelegramGorunumu)}>
          {(Object.keys(GORUNUM_ETIKETLERI) as TakvimTelegramGorunumu[])
            .filter((g) => !(k.sinif === 'saglik' && g === 'baslik'))
            .map((g) => <option key={g} value={g}>{GORUNUM_ETIKETLERI[g]}</option>)}
        </select>
      </td>}
    </tr>
  );
}

const GOOGLE_KARTI_ID = 'takvim-google-karti';

function GoogleKarti({ google, degisti, hata }: { google: TakvimListeSonucu['google']; degisti(): void; hata(m: string | null): void }) {
  const { istemci } = useOfis();
  const [url, setUrl] = useState<string | null>(null);
  const [tarayiciAcildi, setTarayiciAcildi] = useState(false);
  const baglanilabilir = google.istemci === 'hazir' && google.akis !== 'bekliyor' && url === null;

  useEffect(() => {
    if (url === null) return;
    let iptal = false;
    let zamanlayici: ReturnType<typeof setTimeout>;
    async function yokla() {
      const sonuc = await istemci.cagir('takvim.liste', {}, TakvimListeSonucuSemasi);
      if (iptal) return;
      if (sonuc?.ok === true && sonuc.veri.google.akis === 'yok') {
        setUrl(null);
        degisti();
      } else zamanlayici = setTimeout(() => void yokla(), 1500);
    }
    zamanlayici = setTimeout(() => void yokla(), 1500);
    return () => { iptal = true; clearTimeout(zamanlayici); };
  }, [url, istemci, degisti]);

  async function tarayicidaAc(hedefUrl: string) {
    const ac = window.ofis?.googleGirisAc;
    if (ac === undefined) {
      setTarayiciAcildi(false);
      return;
    }
    const onay = await ac(hedefUrl);
    if (!onay.ok) {
      setTarayiciAcildi(false);
      hata(hataMetni(onay.hata));
      return;
    }
    hata(null);
    setTarayiciAcildi(true);
  }

  async function baglan(baglantiId?: string) {
    const s = await istemci.cagir('google.baglan', baglantiId === undefined ? {} : { baglantiId }, GoogleBaglanSonucuSemasi);
    if (s === null) return;
    if (!s.ok) { hata(hataMetni(s)); return; }
    hata(null);
    setUrl(s.veri.url);
    await tarayicidaAc(s.veri.url);
  }
  async function kaldir(id: string) {
    const s = await istemci.cagir('google.kaldir', { id }, GoogleKaldirSonucuSemasi);
    if (s === null) return;
    hata(s.ok ? null : hataMetni(s));
    degisti();
  }
  const yenidenBaglan = google.baglantilar.some((b) => b.durum === 'yeniden_baglan');
  const yazmaIzniYok = google.baglantilar.some((b) => b.durum === 'bagli' && !b.yazma);
  return (
    <section className="kart" aria-label="Google bağlantısı" id={GOOGLE_KARTI_ID} tabIndex={-1}>
      <h3>Google</h3>
      {google.istemci === 'yok' && <p className="ipucu">{GOOGLE_ISTEMCI_YOK_METNI}</p>}
      {yenidenBaglan && <p role="status" className="uyari-kutusu">Google bağlantısı yenilenmeli: Yeniden bağlan.</p>}
      {yazmaIzniYok && <p role="status" className="uyari-kutusu">Görev yazmak için Google'a yazma izni verin.</p>}
      {url === null && google.akisHatasi !== undefined && <p role="status" className="uyari-kutusu">
        {google.akisHatasi === 'hesap_eslesmedi' ? 'Önceki bağlantının Google hesabını seçin.' : 'Google onay akışı tamamlanamadı.'}
      </p>}
      <ul>{google.baglantilar.map((b, i) => (
        <li key={b.id}>Bağlantı {i + 1} · {b.durum === 'bagli' ? 'bağlı' : 'yeniden bağlanmalı'}{' '}
          {b.durum === 'yeniden_baglan' && <button type="button" className="ikincil kucuk"
            disabled={!baglanilabilir} aria-label={`Bağlantı ${i + 1}: Yeniden bağlan`}
            onClick={() => void baglan(b.id)}>Yeniden bağlan</button>}
          {b.durum === 'bagli' && !b.yazma && <button type="button" className="ikincil kucuk"
            disabled={!baglanilabilir} aria-label={`Bağlantı ${i + 1}: Yazma izni ver`}
            onClick={() => void baglan(b.id)}>Yazma izni ver</button>}{' '}
          <button type="button" className="ikincil kucuk" onClick={() => void kaldir(b.id)}>Bağlantıyı kaldır</button></li>
      ))}</ul>
      <div className="satir-dugmeler">
        <button type="button" disabled={!baglanilabilir} onClick={() => void baglan()}>
          Google'a bağlan
        </button>
        {url !== null && (
          <button type="button" className="ikincil" onClick={() => void tarayicidaAc(url)}>Tarayıcıda tekrar aç</button>
        )}
      </div>
      {(url !== null || google.akis === 'bekliyor') && (
        <p className="ipucu" role="status">
          {tarayiciAcildi ? 'Sistem tarayıcısı açıldı; onay bekleniyor (2 dakika içinde kapanır).' : 'Onay bekleniyor (2 dakika içinde kapanır).'}
          {url !== null && !tarayiciAcildi && <> Adresi sistem tarayıcında aç: <code>{url}</code></>}
        </p>
      )}
    </section>
  );
}

export function Takvim({ aktif }: { aktif: boolean }) {
  const { istemci } = useOfis();
  const liste = useVeri(() => istemci.cagir('takvim.liste', {}, TakvimListeSonucuSemasi), 'kisisel-takvim', aktif);
  const [hata, setHata] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const yazim = useGorevYazim(liste.veri, liste.yenile);
  const v = yazim.veri;
  const simdi = useDakikalikSaat(aktif);
  const cakisanlar = v === null ? new Set<TakvimListeSonucu['olaylar'][number]>() : cakisanOlaylar(v.olaylar);
  const hafta = v === null ? [] : haftaGorevleri(v.gorevler, simdi);
  const yazilabilirKaynak = v === null || liste.hataKodu !== null ? [] : yazilabilirKaynaklar(v.kaynaklar);
  function googleyeGit() {
    const k = document.getElementById(GOOGLE_KARTI_ID);
    k?.scrollIntoView({ block: 'center' });
    k?.focus();
  }

  async function yenile() {
    setMesgul(true);
    const s = await istemci.cagir('takvim.yenile', {}, TakvimYenileSonucuSemasi);
    setMesgul(false);
    if (s !== null && !s.ok) setHata(hataMetni(s));
    liste.yenile();
  }
  async function izinIste(tur: 'takvim' | 'animsatici') {
    const s = await istemci.cagir('takvim.izinIste', { tur }, TakvimIzinIsteSonucuSemasi);
    if (s === null) return;
    setHata(s.ok ? (s.veri.durum === 'tamam' ? null : `İzin durumu: ${s.veri.durum}`) : hataMetni(s));
    liste.yenile();
  }

  const kapaliMetni = liste.hataKodu === 'takvim_kapali' ? TAKVIM_KAPALI_METNI
    : liste.hataKodu === KASA_KILITLI ? KASA_KILITLI_METNI : null;
  const kapali = kapaliMetni !== null;
  return (
    <section aria-label="Takvim">
      <div className="sekme-basligi">
        <h2>Takvim</h2>
        <button type="button" className="ikincil" disabled={mesgul || kapali} onClick={() => void yenile()}>Yenile</button>
      </div>
      {kapali && <p role="status" className="ipucu">{kapaliMetni}</p>}
      {!kapali && liste.hata !== null && <p role="alert" className="hata">{liste.hata}</p>}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {v !== null && (
        <>
          {izinGerekliMi(v.mac?.takvim) && (
            <p role="status" className="uyari-kutusu">
              Takvim izni gerekli. <button type="button" className="kucuk" onClick={() => void izinIste('takvim')}>İzin iste</button>
            </p>
          )}
          {izinGerekliMi(v.mac?.animsatici) && (
            <p role="status" className="uyari-kutusu">
              Anımsatıcı izni gerekli. <button type="button" className="kucuk" onClick={() => void izinIste('animsatici')}>İzin iste</button>
            </p>
          )}
          {v.eski && <p role="status" className="ipucu"><span className="rozet sari">Eski</span> Son veri güncel değil{v.sonYenileme !== null && ` (son yenileme ${zamanMetni(v.sonYenileme)})`}.</p>}
          {v.olaylar.length === 0 ? <p className="ipucu">Önümüzdeki günlerde etkinlik yok.</p> : gunlereAyir(v.olaylar).map(({ gun, olaylar }) => (
            <div key={gun} className="kart" role="group" aria-label={tarihMetni(gun)}>
              <h3>{tarihMetni(gun)}</h3>
              <ul>{olaylar.map((o, i) => (
                <li key={`${o.kaynakId}-${o.baslangic}-${i}`}>
                  <strong>{olaySaati(o)}</strong> · <span>{o.baslik.deger}</span> <span className="rozet gri">{ROZET_METINLERI[o.rozet]}</span>
                  {cakisanlar.has(o) && <> <span className="rozet sari">Çakışıyor</span></>}
                </li>
              ))}</ul>
            </div>
          ))}
          {(hafta.length > 0 || yazilabilirKaynak.length > 0) && (
            <section className="kart" aria-label="Önümüzdeki 7 günün görevleri">
              <h3>Görevler · 7 gün</h3>
              <GorevHataKutusu yazim={yazim} gitMetni="Google bağlantısına git" git={googleyeGit} />
              {hafta.map(({ gun, gorevler }) => (
                <div key={gun} role="group" aria-label={`Görevler · ${tarihMetni(gun)}`}>
                  <h4>{tarihMetni(gun)}</h4>
                  <ul>{gorevleriSirala(gorevler).map((g) => (
                    <GorevSatiri key={`${g.kaynakId}-${g.gorevId}`} g={g} yazim={yazim} rozet duzenlenebilir
                      yazilabilir={gorevYazilabilirMi(g, v.kaynaklar)} />
                  ))}</ul>
                </div>
              ))}
              <GorevEkle kaynaklar={yazilabilirKaynak} yazim={yazim} />
            </section>
          )}
          <section className="kart" aria-label="Takvim kaynakları">
            <h3>Kaynaklar</h3>
            {v.kaynaklar.length === 0 ? <p className="ipucu">Kaynak yok. Mac izni ver ya da Google'a bağlan.</p> : (
              <table>
                <thead><tr><th>Ad</th><th>Tür</th><th>Durum</th><th>Sınıf</th>{telegramAcik() && <th>Telegram</th>}</tr></thead>
                <tbody>{v.kaynaklar.map((k) => <KaynakSatiri key={k.id} k={k} degisti={liste.yenile} hata={setHata} />)}</tbody>
              </table>
            )}
            {telegramAcik() && <p className="ipucu">Telegram varsayılanı yalnız saattir; başlık yalnız açtığın kaynakta gider. Sağlık kaynağında başlık seçilemez.</p>}
          </section>
          <GoogleKarti google={v.google} degisti={liste.yenile} hata={setHata} />
        </>
      )}
    </section>
  );
}
