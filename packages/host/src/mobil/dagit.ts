// Telefon yükü dağıtıcısı (mobil-uygulama §4, §11): tür izin listesiyle ilgili işleyiciye gider; hiçbir tür
// genel RPC geçidi açmaz. Anlık görünüm yenilemeleri işleyici sonucundan sonra tetiklenir.
import type { MacYuk, TelYuk } from '@ofis/mobil-protokol';
import type { TerminalIsKapisi } from '../terminal/isGirisi.js';
import type { BugunKaynagi } from './bugun.js';
import type { CihazSatiri, MobilDepo } from './depo.js';
import type { IslemBaglami, IslemSonucu } from './gelen.js';
import type { IsKoprusu } from './isler.js';
import type { MasaIsleri } from './masaIsleri.js';
import type { MobilOnaylar } from './onaylar.js';
import type { PushPlanlayici } from './pushPlan.js';
import { terminalYonlendirmeKur, type TerminalYonlendirmeBaglami } from './terminalYonlendirme.js';
import type { MobilYonetici } from './yonetici.js';

export type AnlikTuru = 'kayit' | 'bugun' | 'proje' | 'onay' | 'ortam' | 'oturum' | 'masa' | 'kota' | 'yonetici';

interface DagiticiBaglami {
  depo: MobilDepo;
  isler: IsKoprusu;
  /** Masaüstü görevleri: mobil_is'te olmayan görevin yanıtı buraya düşer (yoksa `gorev_yok`). */
  masa?: Pick<MasaIsleri, 'yanitla'>;
  /** `is.durdur` işleyicisi (isDurdur.ts); yoksa `desteklenmiyor`. */
  durdur?: (y: Extract<TelYuk, { tur: 'is.durdur' }>, b: IslemBaglami) => Promise<IslemSonucu>;
  /** Yönetici (root) komutları: yoksa `desteklenmiyor`. */
  yonetici?: Pick<MobilYonetici, 'karar' | 'anahtar'>;
  onaylar: MobilOnaylar;
  bugun: BugunKaynagi;
  push: PushPlanlayici;
  cihaz: () => CihazSatiri | null;
  saat: () => number;
  yuk: (y: MacYuk) => Promise<unknown>;
  /** Masa, kota ve yönetici görünümleri isteğe bağlı (bayrak arkası; yoksa gönderilmez). */
  anliklar: Record<Exclude<AnlikTuru, 'masa' | 'kota' | 'yonetici'>, () => Promise<unknown>> & Partial<Record<'masa' | 'kota' | 'yonetici', () => Promise<unknown>>>;
}

export type DagiticiKurulumu = DagiticiBaglami & (
  | { terminal?: undefined; terminalBaglami?: never }
  | { terminal: TerminalIsKapisi; terminalBaglami: TerminalYonlendirmeBaglami }
);

export function dagiticiKur(k: DagiticiKurulumu): (y: TelYuk, b: IslemBaglami) => Promise<IslemSonucu> {
  const { isler, onaylar, bugun, push, anliklar } = k;
  const terminal = k.terminal === undefined ? undefined : terminalYonlendirmeKur({
    ...k.terminalBaglami, kapi: k.terminal, depo: k.depo, yetkili: (b) => onaylar.oturumGecerli(b.cihazId), saat: k.saat,
  });
  return async (y, b) => {
    switch (y.tur) {
      case 'is.gonder': return terminal?.gonder(y, b) ?? isler.gonder(y, b);
      case 'is.iptal': return isler.iptal(y, b);
      case 'is.yanitla':
        if (k.depo.is(y.gorevId) !== null) return isler.yanitla(y, b);
        if (terminal?.kayitli(y.gorevId)) return terminal.yurut(y, b);
        return k.masa === undefined ? { durum: 'ret', kod: 'gorev_yok' } : k.masa.yanitla(y, b);
      case 'is.ek': return isler.ek(y);
      case 'is.durdur':
        if (terminal?.kayitli(y.gorevId) && k.depo.is(y.gorevId) === null) return terminal.yurut(y, b);
        return k.durdur === undefined ? { durum: 'ret', kod: 'desteklenmiyor' } : k.durdur(y, b);
      case 'terminal.ekran.iste':
      case 'terminal.tus':
      case 'terminal.kapat': {
        if (terminal === undefined) return { durum: 'ret', kod: 'desteklenmiyor' };
        // Ekran yükü (canlı, saklanmaz) işlem sonucundan önce gider.
        const { sonuc, ekran } = await terminal.ekran(y, b);
        if (ekran !== undefined) await k.yuk(ekran);
        return sonuc;
      }
      case 'yonetici.karar':
        return k.yonetici === undefined ? { durum: 'ret', kod: 'desteklenmiyor' } : k.yonetici.karar(y, b);
      case 'yonetici.anahtar':
        return k.yonetici === undefined ? { durum: 'ret', kod: 'desteklenmiyor' } : k.yonetici.anahtar(y, b);
      case 'onay.karar': {
        const s = await onaylar.karar(y, b);
        void anliklar.onay();
        return s;
      }
      case 'oturum.ac': {
        const { sonuc, durum } = await onaylar.oturumAc(y.pin, b.cihazId);
        await k.yuk(durum);
        if (sonuc.durum === 'tamam') void anliklar.onay();
        return sonuc;
      }
      case 'oturum.kapat': {
        const s = onaylar.oturumKapat();
        await anliklar.oturum();
        return s;
      }
      case 'calistir.iste': {
        // Kart listesi sonuçtan önce gider: telefon onay kartını hemen bulur.
        const s = await onaylar.calistir(y, b);
        if (s.durum === 'tamam') await anliklar.onay();
        // Profil listesi bu istekle tazelenmiş olabilir (seçim gerekiyor, profil silinmiş ya da eklenmiş).
        if (s.durum === 'tamam' || s.kod === 'calistir_hatasi') void anliklar.proje();
        return s;
      }
      case 'hatirlatma.eylem': {
        const s = bugun.hatirlatmaEylem(y, b);
        if (s.durum === 'tamam') { void anliklar.bugun(); void push.yenile(k.cihaz()); }
        return s;
      }
      case 'not.tamamla': {
        const s = bugun.notTamamla(y);
        // Saatli yapılacak röle planındadır: tamamlanan işin bildirimi gitmesin diye plan hemen yenilenir.
        if (s.durum === 'tamam') { void anliklar.bugun(); void push.yenile(k.cihaz()); }
        return s;
      }
      case 'not.ertele': {
        const s = bugun.notErtele(y, b);
        // Vade değişti: Bugün paketi ve saatli yapılacağın push planı hemen tazelenir; ret tazelemez.
        if (s.durum === 'tamam') { void anliklar.bugun(); void push.yenile(k.cihaz()); }
        return s;
      }
      case 'gorev.tamamla':
      case 'gorev.ekle':
      case 'gorev.guncelle':
      case 'gorev.sil': {
        const s = y.tur === 'gorev.tamamla' ? await bugun.gorevTamamla(y)
          : y.tur === 'gorev.ekle' ? await bugun.gorevEkle(y)
            : y.tur === 'gorev.guncelle' ? await bugun.gorevGuncelle(y) : await bugun.gorevSil(y);
        // Önbellek yazımla güncellendi ya da telefonun gördüğü görev/izin bayatladı: Bugün paketi hemen tazelenir.
        if (s.durum !== 'ret' || s.kod === 'gorev_yok' || s.kod === 'google_yazma_izni' || s.kod === 'salt_okunur') void anliklar.bugun();
        return s;
      }
      case 'push.abone': {
        if (!k.depo.pushYaz(b.cihazId, { endpoint: y.endpoint, p256dh: y.p256dh, auth: y.auth })) return { durum: 'ret', kod: 'cihaz_iptal' };
        void push.yenile(k.cihaz(), true);
        return { durum: 'tamam' };
      }
      case 'push.deneme': {
        // Gerçek yol (Mac → röle → telefon); kayıt modunda da nötr. `istendi` telefon saatidir.
        const sn = y.istendi === undefined ? null : Math.max(0, Math.round((k.saat() - y.istendi) / 1000));
        const gitti = await push.simdi(k.cihaz(), {
          anahtar: `deneme|${y.islemId}`, tur: 'deneme', baslik: 'Meanval',
          govde: sn === null ? 'Deneme bildirimi' : `Deneme bildirimi · ${sn} sn`, etiket: 'deneme',
        });
        return gitti ? { durum: 'tamam' } : { durum: 'ret', kod: 'push_yok' };
      }
      case 'esitle.iste': {
        await anliklar.kayit();
        for (const ne of y.neler) {
          if (ne === 'gorev') { await isler.esitle(); await anliklar.masa?.(); }
          else if (ne === 'onay') { await anliklar.onay(); await anliklar.yonetici?.(); }
          else await anliklar[ne]();
        }
        return { durum: 'tamam' };
      }
    }
  };
}
