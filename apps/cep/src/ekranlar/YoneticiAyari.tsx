// Ayarlar > Yönetici komutları: Mac'teki kurulum durumu, yerel anahtar (üret/gönder/sil) ve parmak izi eşleşmesi.
// Kurulum Mac başında yapılır; parmak izi iki ekranda aynı olmalıdır.
import { useEffect, useState, type ReactElement } from 'react';
import { kurulumDurumu, parmakIziEslesmesi, type ParmakIziEslesmesi, type YoneticiKurulumu } from '../cekirdek/yonetici.js';
import { useAnlik, useIstemci } from '../bilesenler/CepBaglami.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { Bolum } from '../bilesenler/Kabuk.js';
import { DurumRozeti, IslemDurumu, Serit, type Ton } from '../bilesenler/Rozet.js';

export const KURULUM_ETIKETI: Readonly<Record<YoneticiKurulumu, { etiket: string; ton: Ton }>> = {
  kurulu: { etiket: 'Mac’te kurulu', ton: 'iyi' },
  kurulu_degil: { etiket: 'Mac’te kurulu değil', ton: 'durgun' },
  iptal: { etiket: 'İptal edildi', ton: 'hata' },
  bilinmiyor: { etiket: 'Bilinmiyor', ton: 'bilinmiyor' },
};

const ESLESME: Readonly<Record<ParmakIziEslesmesi, { etiket: string; ton: Ton }>> = {
  eslesiyor: { etiket: 'Mac’teki ile eşleşiyor', ton: 'iyi' },
  eslesmiyor: { etiket: 'Mac’teki ile EŞLEŞMİYOR', ton: 'hata' },
  bilinmiyor: { etiket: 'Eşleşme henüz bilinmiyor', ton: 'bilinmiyor' },
};

/** Yol Mac'teki Ofis uygulamasında gösterilir; burada uydurulmaz. */
export const KURULUM_KOMUTU = 'sudo "/Applications/Meanval Ofis.app/Contents/Resources/meanval-kok" kur <Mac’teki bekleyen anahtar dosyası>';

export function YoneticiAyari(): ReactElement {
  const istemci = useIstemci();
  const a = useAnlik();
  const anahtar = istemci.yonetici.anahtar;
  const [parmakIzi, setParmakIzi] = useState<string | null>(null);
  const [yuklendi, setYuklendi] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const [islemId, setIslemId] = useState<string | null>(null);
  const [mesaj, setMesaj] = useState<string | null>(null);
  const [silOnay, setSilOnay] = useState(false);
  const [kopyalandi, setKopyalandi] = useState<boolean | null>(null);
  const kurulum = kurulumDurumu(a);
  const eslesme = parmakIziEslesmesi(a, parmakIzi);

  const yenile = async (): Promise<void> => {
    setParmakIzi(await anahtar.parmakIzi());
    setYuklendi(true);
  };
  useEffect(() => void yenile(), [anahtar]);

  async function uret(): Promise<void> {
    setMesgul(true);
    setMesaj(null);
    try {
      setIslemId(await istemci.yonetici.anahtarGonder());
    } catch {
      setMesaj('Anahtar üretilemedi ya da gönderilemedi (tarayıcı Ed25519 desteklemiyor olabilir).');
    }
    await yenile();
    setMesgul(false);
  }

  async function sil(): Promise<void> {
    setMesgul(true);
    await anahtar.sil();
    setSilOnay(false);
    setIslemId(null);
    setMesaj('Anahtar bu telefondan silindi. Mac’te `meanval-kok iptal` çalıştır ya da yeni anahtarla yeniden kur.');
    await yenile();
    setMesgul(false);
  }

  async function kopyala(): Promise<void> {
    try {
      await navigator.clipboard.writeText(KURULUM_KOMUTU);
      setKopyalandi(true);
    } catch {
      setKopyalandi(false);
    }
  }

  const durum = KURULUM_ETIKETI[kurulum];
  const e = ESLESME[eslesme];
  return (
    <Bolum baslik="Yönetici komutları" ikon="anahtar">
      <p className="t-meta">Mac’te root gerektiren komutları telefondan onaylamak için bu telefona özel bir anahtar kurulur.</p>
      <dl className="c-tanim">
        <dt>Kurulum</dt>
        <dd><DurumRozeti ton={durum.ton} etiket={durum.etiket} /></dd>
      </dl>
      {!yuklendi ? null : parmakIzi === null ? (
        <div className="c-eylemler">
          <button type="button" className="c-dugme c-dugme-ana" disabled={mesgul} onClick={() => void uret()}>
            <Ikon ad="anahtar" /> Anahtar üret ve Mac’e gönder
          </button>
        </div>
      ) : (
        <>
          <p className="t-meta">Bu telefonun parmak izi</p>
          <div className="c-parmak-izi" role="group" aria-label="Parmak izi">
            {parmakIzi.split(' ').map((g, i) => <span key={i}>{g}</span>)}
          </div>
          <DurumRozeti ton={e.ton} etiket={e.etiket} />
          {eslesme === 'eslesmiyor' ? (
            <Serit ton="hata" rol="alert">Parmak izleri farklı. Kurulumu yapma; Mac’teki anahtarı iptal edip yeniden kur.</Serit>
          ) : null}
          <p className="c-govde">Kurulumu Mac başında yap: Mac ekranındaki parmak izi bununla aynı olmalı.</p>
          <pre className="c-yonetici-komut" aria-label="Kurulum komutu" tabIndex={0}>{KURULUM_KOMUTU}</pre>
          <p className="t-meta">Dosya yolunu bilmiyorsan Mac’teki Ofis uygulamasının gösterdiği komutu kullan.</p>
          <div className="c-eylemler">
            <button type="button" className="c-dugme" onClick={() => void kopyala()}>Komutu kopyala</button>
            <button type="button" className="c-dugme" disabled={mesgul} onClick={() => void uret()}>
              <Ikon ad="gonder" /> Anahtarı Mac’e yeniden gönder
            </button>
          </div>
          {kopyalandi === null ? null : <p className="t-meta" role="status">{kopyalandi ? 'Kopyalandı.' : 'Kopyalanamadı; komutu elle seç.'}</p>}
          {silOnay ? (
            <div className="c-eylemler">
              <button type="button" className="c-dugme c-dugme-tehlike" disabled={mesgul} onClick={() => void sil()}>Eminim, anahtarı sil</button>
              <button type="button" className="c-dugme" onClick={() => setSilOnay(false)}>Vazgeç</button>
            </div>
          ) : (
            <button type="button" className="c-dugme c-dugme-tehlike" onClick={() => setSilOnay(true)}>
              <Ikon ad="cop" /> Anahtarı sil
            </button>
          )}
        </>
      )}
      {islemId === null ? null : <IslemDurumu kayit={a.islemler[islemId]} tamamEtiketi="Anahtar Mac’e iletildi" />}
      {mesaj === null ? null : <p className="t-meta" role="status">{mesaj}</p>}
    </Bolum>
  );
}
