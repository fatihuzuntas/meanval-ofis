// Bildirim politikası kabul kartı (v4 §26.5, §27.0; plan §21.2): Telegram ve Mac kanalları için bağımsız
// kabul kartı. Host `bildirim.politikaKabul`: `karar: 'onizle'` kartı verir, `karar: 'kabul'` gösterilen
// özetle kabul eder (yapılandırma değiştiyse host reddeder; kart yeniden alınır). Metot/kanal yoksa görünmez.
import { useEffect, useState } from 'react';
import { BildirimPolitikaKabulSonucuSemasi, type BildirimPolitikaKabulSonucu, type TelegramBaglanti } from '@ofis/contracts';
import { useModRev, useOfis } from '../durum/baglam.js';
import { hataMetni, type RpcIstemcisi } from '../durum/istemci.js';
import { zamanMetni } from '../ortak/bicim.js';

export type PolitikaKanali = BildirimPolitikaKabulSonucu['kanal'];

export const TELEGRAM_UCUNCU_TARAF_NOTU =
  "Telegram üçüncü taraftır: gönderilen mesaj Telegram'ın sunucularından geçer ve ofisin denetimi dışında saklanabilir. " +
  'Mesajlarda yalnız aşağıdaki türler, gerçek ad ve içerik taşımayan kısa metinle gider.';

export const MAC_YEREL_NOTU =
  'Mac bildirimi yereldir; üçüncü taraf sunucuya gitmez. Yalnız aşağıdaki olay türleri Bildirim Merkezi’ne gönderilir.';

export const OLAY_TURU_ETIKETLERI: Readonly<Record<string, string>> = {
  gunluk_ozet: 'Günlük özet', payment_due: 'Ödeme vadesi', service_expiring: 'Hizmet bitiyor', task_done: 'Görev bitti',
  approval_pending: 'Onay bekliyor', coolify_unhealthy: 'Coolify sağlıksız', bill_due: 'Fatura vadesi', kisisel_hatirlatma: 'Kişisel hatırlatma',
};

const SIR_SORUNU = {
  bot_yok: 'Bot anahtarı Keychain’de bulunamadı ya da geçersiz; Telegram’a mesaj gönderilemiyor.',
  sohbet_yok: 'Sohbet kimliği Keychain’de bulunamadı ya da geçersiz; Telegram’a mesaj gönderilemiyor.',
} as const;

/** Telegram bağlantısının dürüst durumu: sır yoksa ya da gelen dinleme duruyorsa açıkça söyler. */
export function TelegramBaglantiSatiri({ b }: { b: TelegramBaglanti }) {
  if (b.sir !== 'hazir') return <p role="status" className="uyari-kutusu">{SIR_SORUNU[b.sir]}</p>;
  if (b.dinleme === 'hatali') {
    return <p role="status" className="uyari-kutusu">
      Telegram’dan gelen yanıtlar alınamıyor{b.sonHata === null ? '' : ` (son hata ${zamanMetni(b.sonHata)})`};
      düğme yanıtları ve komutlar işlenmiyor. Ofis yeniden denemeyi sürdürüyor.
    </p>;
  }
  return <p role="status" className="ipucu">
    Telegram bağlantısı hazır{b.dinleme === 'dinliyor' ? '; gelen yanıtlar dinleniyor' : ''}.
  </p>;
}

function onizle(istemci: RpcIstemcisi, kanal: PolitikaKanali) {
  return istemci.cagir('bildirim.politikaKabul', { kanal, karar: 'onizle' }, BildirimPolitikaKabulSonucuSemasi);
}

export function PolitikaKartiGorunumu({ kart, kayitModu, mesgul, hata, onKabul }: {
  kart: BildirimPolitikaKabulSonucu; kayitModu: boolean; mesgul: boolean; hata: string | null; onKabul(): void;
}) {
  const bolgeAdi = kart.kanal === 'mac' ? 'Mac bildirim politikası' : 'Bildirim politikası';
  return (
    <section className="kart" aria-label={bolgeAdi}>
      <h3>Bildirim politikası <span className="rozet gri">{kart.kanal === 'telegram' ? 'Telegram' : 'Mac'}</span></h3>
      <p>Alıcı: <strong>{kayitModu ? 'Kayıt modunda gizli' : kart.alici}</strong></p>
      {kart.baglanti !== undefined && <TelegramBaglantiSatiri b={kart.baglanti} />}
      {kart.ucuncuTaraf
        ? <p className="uyari-kutusu">{TELEGRAM_UCUNCU_TARAF_NOTU}</p>
        : <p className="ipucu">{MAC_YEREL_NOTU}</p>}
      <ul aria-label="Gönderilecek olay türleri">
        {kart.olaylar.map((o) => <li key={o}>{OLAY_TURU_ETIKETLERI[o] ?? o}</li>)}
      </ul>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {kart.kabul !== null
        ? <p role="status" className="basari">Bu alıcı ve olay türleri için politika kabul edildi ({zamanMetni(kart.kabul.kabulAni)}).</p>
        : <div className="satir-dugmeler"><button type="button" disabled={mesgul || kayitModu || kart.olaylar.length === 0} onClick={onKabul}>Kabul ediyorum</button></div>}
    </section>
  );
}

export function PolitikaKabulu({
  kanal = 'telegram',
  onKabulEdildi,
}: {
  kanal?: PolitikaKanali;
  onKabulEdildi?: (kanal: PolitikaKanali) => void;
} = {}) {
  const { istemci, kayitModu } = useOfis();
  const modRev = useModRev(istemci);
  const [kart, setKart] = useState<BildirimPolitikaKabulSonucu | null>(null);
  const [aliciYok, setAliciYok] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);

  useEffect(() => {
    let iptal = false;
    setKart(null);
    setAliciYok(false);
    void onizle(istemci, kanal).then((s) => {
      if (iptal || s === null) return;
      if (s.ok) setKart(s.veri);
      // Kanal açık ama sohbet kimliği okunamıyor: kart sessizce kaybolmaz.
      else if (s.kod === 'alici_yok') setAliciYok(true);
    });
    return () => {
      iptal = true;
    };
  }, [istemci, kanal, modRev]);

  async function kabul() {
    if (kart === null || mesgul) return;
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir(
      'bildirim.politikaKabul',
      { kanal: kart.kanal, karar: 'kabul', configHash: kart.configHash, olaylar: [...kart.olaylar] },
      BildirimPolitikaKabulSonucuSemasi,
    );
    if (s === null) {
      setMesgul(false);
      return;
    }
    if (s.ok) {
      setKart(s.veri);
      onKabulEdildi?.(s.veri.kanal);
    } else {
      setHata(hataMetni(s));
      // Yapılandırma değişmiş olabilir: güncel kartı yeniden al.
      const yeni = await onizle(istemci, kanal);
      if (yeni !== null && yeni.ok) setKart(yeni.veri);
    }
    setMesgul(false);
  }

  if (kart === null) {
    return aliciYok ? <section className="kart" aria-label="Bildirim politikası">
      <h3>Bildirim politikası <span className="rozet gri">Telegram</span></h3>
      <TelegramBaglantiSatiri b={{ sir: 'sohbet_yok', dinleme: 'kapali', sonHata: null }} />
    </section> : null;
  }
  return <PolitikaKartiGorunumu kart={kart} kayitModu={kayitModu} mesgul={mesgul} hata={hata} onKabul={() => void kabul()} />;
}
