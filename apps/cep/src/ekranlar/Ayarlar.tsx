// Ayarlar: eşleme durumu, uygulama kilidi, bildirim izni ve deneme bildirimi, eşitle, "Bu cihazı unut".
import { useEffect, useId, useState, type FormEvent, type ReactElement } from 'react';
import { kisaKimlik } from '@ofis/mobil-protokol';
import type { EslemeBilgisi, KaliciDepolama, KilitAyari } from '../cekirdek/depo.js';
import {
  pinDegistir, pinGecerliMi, tarayiciWebAuthn, webauthnDegistir, type KilitDegisimSonucu, type MevcutKilitDogrulamasi,
} from '../cekirdek/kilit.js';
import { useAnlik, useIstemci, useTarayici } from '../bilesenler/CepBaglami.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { Bolum, EkranBasligi } from '../bilesenler/Kabuk.js';
import { DurumRozeti, saatMetni, Serit, tarihSaatMetni } from '../bilesenler/Rozet.js';
import { YoneticiAyari } from './YoneticiAyari.js';

const BAGLANTI_ETIKETI = {
  kapali: 'Kapalı',
  baglaniyor: 'Bağlanıyor',
  canli: 'Bağlı',
  bekliyor: 'Yeniden denenecek',
  iptal: 'Cihaz iptal edildi',
} as const;

const DEPOLAMA_ETIKETI: Record<KaliciDepolama, string> = {
  verildi: 'İzin verildi',
  verilmedi: 'İzin verilmedi',
  desteklenmiyor: 'Tarayıcı desteklemiyor',
};

export const DENEME_YANIT_MS = 8_000;

/** Doğrulama başarısızsa gösterilecek metin; başarılıysa null. */
export function kilitDegisimHataMetni(s: KilitDegisimSonucu): string | null {
  if (s.sonuc === 'tamam') return null;
  if (s.sonuc === 'platform_yok') return 'Bu cihazda platform doğrulayıcısı yok; PIN kullan.';
  if (s.pin?.sonuc === 'yanlis') return `Mevcut PIN yanlış. Kalan deneme: ${s.pin.kalan}.`;
  if (s.pin?.sonuc === 'bekle') return `Çok fazla yanlış deneme. ${saatMetni(s.pin.beklemeBitis)}’e kadar bekle.`;
  return 'Mevcut kilit doğrulanamadı; değişiklik yapılmadı.';
}

function Kilit(): ReactElement {
  const istemci = useIstemci();
  const kimlik = useId();
  const [ayar, setAyar] = useState<KilitAyari | null>(null);
  const [pin, setPin] = useState('');
  const [mevcutPin, setMevcutPin] = useState('');
  const [mesaj, setMesaj] = useState<string | null>(null);
  const yenile = () => void istemci.depo.kilitAl().then(setAyar);
  useEffect(yenile, [istemci]);
  // Kurulu kilit değişmeden önce mevcut yöntemle doğrulanır (açık telefonda PIN ezilemesin).
  const mevcutPinGerekli = ayar?.yontem === 'pin';
  const mevcutPinTamam = !mevcutPinGerekli || pinGecerliMi(mevcutPin);
  const mevcut = (): MevcutKilitDogrulamasi =>
    ayar?.yontem === 'webauthn' ? { webauthn: tarayiciWebAuthn() } : mevcutPinGerekli ? { pin: mevcutPin } : {};

  async function pinKaydet(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!pinGecerliMi(pin) || !mevcutPinTamam) return;
    const s = await pinDegistir(istemci.depo, pin, mevcut(), Date.now());
    setPin('');
    setMevcutPin('');
    setMesaj(kilitDegisimHataMetni(s) ?? 'Uygulama PIN’i kuruldu.');
    yenile();
  }

  async function parmakIzi(): Promise<void> {
    if (!mevcutPinTamam) {
      setMesaj('Önce mevcut PIN’i gir.');
      return;
    }
    try {
      const s = await webauthnDegistir(istemci.depo, tarayiciWebAuthn(), mevcut(), Date.now());
      setMesaj(kilitDegisimHataMetni(s) ?? 'Parmak izi / ekran kilidi kuruldu.');
    } catch {
      setMesaj('Kurulum iptal edildi.');
    }
    setMevcutPin('');
    yenile();
  }

  return (
    <Bolum baslik="Uygulama kilidi" ikon="kilit">
      <p className="t-meta">
        Şu an:{' '}
        {ayar === null ? '…' : ayar.yontem === 'webauthn' ? 'parmak izi / ekran kilidi' : ayar.yontem === 'pin' ? 'uygulama PIN’i' : 'kilit yok'}.
        Son açılıştan 6 saat sonra istenir. Kilit zorunludur; yalnız yöntemi değiştirilebilir.
        {ayar?.yontem === 'webauthn' ? ' Değiştirmeden önce mevcut parmak izi / ekran kilidi sorulur.' : null}
      </p>
      {mevcutPinGerekli ? (
        <div className="c-form">
          <label htmlFor={`${kimlik}-mevcut`}>Mevcut uygulama PIN’i</label>
          <input
            id={`${kimlik}-mevcut`}
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            maxLength={4}
            value={mevcutPin}
            onChange={(e) => setMevcutPin(e.target.value.replace(/[^0-9]/g, ''))}
          />
        </div>
      ) : null}
      <div className="c-eylemler">
        <button type="button" className="c-dugme" disabled={!mevcutPinTamam} onClick={() => void parmakIzi()}>
          <Ikon ad="kalkan" /> Parmak izi ile kilitle
        </button>
      </div>
      <form className="c-form" onSubmit={(e) => void pinKaydet(e)}>
        <label htmlFor={`${kimlik}-pin`}>Yeni uygulama PIN’i (4 hane)</label>
        <div className="c-satir-form">
          <input
            id={`${kimlik}-pin`}
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={4}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, ''))}
          />
          <button type="submit" className="c-dugme" disabled={!pinGecerliMi(pin) || !mevcutPinTamam}>
            PIN kur
          </button>
        </div>
      </form>
      {mesaj === null ? null : <p className="t-meta" role="status">{mesaj}</p>}
    </Bolum>
  );
}

function Bildirimler(): ReactElement {
  const istemci = useIstemci();
  const a = useAnlik();
  const tarayici = useTarayici();
  const [izin, setIzin] = useState(tarayici.bildirimIzni());
  const [mesaj, setMesaj] = useState<string | null>(null);
  const [denemeIstendi, setDenemeIstendi] = useState(false);
  const [denemeId, setDenemeId] = useState<string | null>(null);
  const [zamanDoldu, setZamanDoldu] = useState(false);
  const sonuc = denemeId === null ? undefined : a.islemler[denemeId]?.durum;
  const yanitBekleniyor = denemeId !== null && (sonuc === undefined || sonuc === 'rolede' || sonuc === 'gonderiliyor');

  useEffect(() => {
    if (!yanitBekleniyor) return;
    const zamanlayici = setTimeout(() => setZamanDoldu(true), DENEME_YANIT_MS);
    return () => clearTimeout(zamanlayici);
  }, [denemeId, yanitBekleniyor]);

  async function ac(): Promise<void> {
    setDenemeId(null);
    const sonuc = await tarayici.bildirimIzniIste();
    setIzin(sonuc);
    if (sonuc !== 'granted') {
      setMesaj('İzin verilmedi; hatırlatmalar telefona gelmez.');
      return;
    }
    const kayit = await tarayici.swKaydi();
    if (kayit === null) {
      setMesaj('Service worker hazır değil; sayfayı yenileyip yeniden dene.');
      return;
    }
    try {
      await istemci.pushAbone(kayit.pushManager);
      setMesaj('Bildirim aboneliği açıldı. Anahtarlar Mac’e şifreli gönderilmek üzere kaydedildi.');
    } catch {
      setMesaj('Abonelik tamamlanamadı (röle push kapalı olabilir).');
    }
  }

  async function dene(): Promise<void> {
    setDenemeId(null);
    setZamanDoldu(false);
    setDenemeIstendi(true);
    setMesaj(null);
    try {
      setDenemeId(await istemci.pushDeneme());
    } catch {
      setMesaj('Deneme isteği kaydedilemedi.');
    } finally {
      setDenemeIstendi(false);
    }
  }

  let durumMetni = mesaj;
  if (denemeIstendi) durumMetni = 'Deneme isteği hazırlanıyor…';
  else if (yanitBekleniyor) {
    durumMetni = zamanDoldu
      ? a.mac.cevrimici ? 'Mac’ten yanıt gelmedi — kuyruğa alındı' : 'Mac çevrimdışı — kuyruğa alındı'
      : 'Mac’ten yanıt bekleniyor…';
  } else if (sonuc === 'tamam' || sonuc === 'zaten') durumMetni = 'Mac deneme bildirimini tetikledi.';
  else if (sonuc === 'ret' && denemeId !== null && a.islemler[denemeId]?.kod === 'push_yok') {
    durumMetni = 'Mac’te bu cihazın bildirim aboneliği yok — önce “Aboneliği yenile”.';
  } else if (sonuc !== undefined) durumMetni = 'Deneme isteği tamamlanamadı.';

  return (
    <Bolum baslik="Bildirimler" ikon="zil">
      <p className="t-meta">
        İzin:{' '}
        {izin === 'granted' ? 'verildi' : izin === 'denied' ? 'engelli (tarayıcı ayarlarından aç)' : izin === 'default' ? 'sorulmadı' : 'desteklenmiyor'}
      </p>
      <div className="c-eylemler">
        <button type="button" className="c-dugme c-dugme-ana" disabled={izin === 'desteklenmiyor' || izin === 'denied'} onClick={() => void ac()}>
          <Ikon ad="zil" /> {izin === 'granted' ? 'Aboneliği yenile' : 'Bildirimleri aç'}
        </button>
        <button type="button" className="c-dugme" disabled={izin !== 'granted' || denemeIstendi || (yanitBekleniyor && !zamanDoldu)} onClick={() => void dene()}>
          Deneme bildirimi
        </button>
      </div>
      {durumMetni === null ? null : <p className="t-meta" role="status">{durumMetni}</p>}
    </Bolum>
  );
}

export function Ayarlar(): ReactElement {
  const istemci = useIstemci();
  const a = useAnlik();
  const [esleme, setEsleme] = useState<EslemeBilgisi | null>(null);
  const [kalicilik, setKalicilik] = useState<KaliciDepolama | null>(null);
  const [unutOnay, setUnutOnay] = useState(false);
  useEffect(() => void istemci.depo.eslemeAl().then(setEsleme), [istemci]);
  useEffect(() => void istemci.depo.kaliciDepolamaAl().then(setKalicilik), [istemci]);

  return (
    <div className="c-ekran">
      <EkranBasligi baslik="Ayarlar" geri="daha" />
      <Bolum baslik="Eşleme" ikon="telefon">
        {esleme === null ? (
          <p className="t-bos">Eşlenmedi.</p>
        ) : (
          <dl className="c-tanim">
            <dt>Cihaz</dt>
            <dd>{kisaKimlik(esleme.cihazId)}</dd>
            <dt>Mac anahtarı</dt>
            <dd>{kisaKimlik(esleme.macE)}</dd>
            <dt>Röle</dt>
            <dd className="t-kesik">{esleme.roleUrl}</dd>
            <dt>Eşlendi</dt>
            <dd>{tarihSaatMetni(esleme.eslendi)}</dd>
            <dt>Kalıcı depolama</dt>
            <dd>{kalicilik === null ? 'Henüz istenmedi' : DEPOLAMA_ETIKETI[kalicilik]}</dd>
            <dt>Bağlantı</dt>
            <dd>
              <DurumRozeti ton={a.baglanti === 'canli' ? 'iyi' : a.baglanti === 'iptal' ? 'hata' : 'durgun'} etiket={BAGLANTI_ETIKETI[a.baglanti]} />
            </dd>
          </dl>
        )}
        <div className="c-eylemler">
          <button type="button" className="c-dugme" onClick={() => void istemci.esitle()}>
            <Ikon ad="dongu" /> Şimdi eşitle
          </button>
        </div>
      </Bolum>
      <Kilit />
      <Bildirimler />
      <YoneticiAyari />
      <Bolum baslik="Bu cihazı unut" ikon="cop">
        <Serit ton="uyari">Anahtarlar, eşleme, önbellek ve sohbet geçmişi bu telefondan silinir. Mac’te cihazı ayrıca iptal et.</Serit>
        {unutOnay ? (
          <div className="c-eylemler">
            <button type="button" className="c-dugme c-dugme-tehlike" onClick={() => void istemci.unut()}>
              Eminim, sil
            </button>
            <button type="button" className="c-dugme" onClick={() => setUnutOnay(false)}>
              Vazgeç
            </button>
          </div>
        ) : (
          <button type="button" className="c-dugme c-dugme-tehlike" onClick={() => setUnutOnay(true)}>
            Bu cihazı unut
          </button>
        )}
      </Bolum>
    </div>
  );
}
