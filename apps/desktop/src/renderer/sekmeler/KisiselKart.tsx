// Kişisel sekmesi kartları: kayıt modu kilidi ve ilaç etkinleştirme kartı (v4 §27.0, §27.1, §28.4).
import { telegramAcik } from '../ozellikler.js';

/** v4 §27.1 "Tel üstünde ne var": ilk kanal ayar kartında aynen gösterilir. */
export const TEL_USTU_METNI =
  "Telegram'ın gördüğü: mesaj zamanı, `Hatırlatma` + zaman dilimi, düğme adları, hangi düğmeye basıldığı ve basılma zamanı. " +
  'Görmediği: ad, doz, hastalık, plan sayısı dışında hiçbir içerik. Bu görünürlük kabul edilmiştir; ' +
  'yanıtın da yerelde kalması istenirse kip `yalnizHatirlatma` seçilebilir (§30.3 soru 4).';

export const KAYIT_MODU_TAKASI_METNI =
  "Kayıt modunda Mac bildirimi gösterilmez. Varsayılan kipte Telegram'a dilimsiz `Hatırlatma` + düğme gider; " +
  "telefonda görünür, ama Mac'te Telegram Desktop açıksa bildirimi ekran kaydına düşebilir.";

/** Telegram kapalıyken: Mac bildirimi ve Meanval Cep'te görünen içerik. */
const CEP_USTUNDE_METNI =
  "Mac bildirimi ve telefondaki Meanval'de görünen: mesaj zamanı, `Hatırlatma` + zaman dilimi, düğme adları, hangi düğmeye basıldığı ve basılma zamanı. " +
  'Görünmeyen: ad, doz, hastalık, plan sayısı dışında hiçbir içerik.';
const KAYIT_MODU_MAC_METNI = 'Kayıt modunda Mac bildirimi gösterilmez; hatırlatma telefondaki Meanval üzerinden iletilir.';

export function KayitModuKilidi() {
  return (
    <div className="kart" role="status" aria-label="Kişisel içerik kilitli">
      <h3>Kişisel sekmesi kilitli</h3>
      <p>Kayıt modu açıkken kişisel içerik bu pencerede gösterilmez.</p>
    </div>
  );
}

export function EtkinlestirmeKarti() {
  return (
    <section className="kart" aria-label="İlaç hatırlatması etkinleştirme">
      <h3>İlaç hatırlatması</h3>
      {telegramAcik() ? (
        <>
          <h4>Tel üstünde ne var</h4>
          <p>{TEL_USTU_METNI}</p>
          <p className="ipucu">{KAYIT_MODU_TAKASI_METNI}</p>
        </>
      ) : (
        <>
          <h4>Bildirimde ne var</h4>
          <p>{CEP_USTUNDE_METNI}</p>
          <p className="ipucu">{KAYIT_MODU_MAC_METNI}</p>
        </>
      )}
      <h4>Oturum açılışında başlat</h4>
      <p>
        Pencere kapansa da uygulama menü çubuğunda (tray) yaşar ve hatırlatmalar gelir. Bilgisayar yeniden açılınca da
        gelmesi için menü çubuğundaki simgeden "Oturum açılışında başlat" seçeneğini açabilirsin; uygulama bunu kendiliğinden açmaz.
      </p>
    </section>
  );
}
