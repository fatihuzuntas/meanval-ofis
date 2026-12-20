// Uygulama kökü: kilit, eşleme ve ana kabuk (üst bant, ekran, alt gezinme); geri tuşu için geçmiş durumu.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import type { EslemeQr } from '@ofis/mobil-protokol';
import type { DerinBagHedefi } from './cekirdek/derinBag.js';
import type { EslemeHataKodu } from './cekirdek/esleme.js';
import { ekranOku, ekranSil, ekranYaz } from './cekirdek/ekranKaydi.js';
import { kilitGerekliMi, kilitKuruluMu, type WebAuthnOrtami } from './cekirdek/kilit.js';
import { CepIstemcisi, type CepOrtami } from './bilesenler/CepIstemcisi.js';
import { CepSaglayici, type EkranAdi, type Gezinme, type IsTaslagi, type TarayiciYuzeyi } from './bilesenler/CepBaglami.js';
import { DahaFazla } from './bilesenler/DahaFazla.js';
import { AltGezinme, UstBant } from './bilesenler/Kabuk.js';
import { Serit } from './bilesenler/Rozet.js';
import { Ayarlar } from './ekranlar/Ayarlar.js';
import { Bugun } from './ekranlar/Bugun.js';
import { Esleme } from './ekranlar/Esleme.js';
import { Gorevler } from './ekranlar/Gorevler.js';
import { IsVer } from './ekranlar/IsVer.js';
import { Kilit } from './ekranlar/Kilit.js';
import { KilitKur } from './ekranlar/KilitKur.js';
import { Onaylar } from './ekranlar/Onaylar.js';
import { Ortamlar } from './ekranlar/Ortamlar.js';
import { Projeler } from './ekranlar/Projeler.js';
import { Soru } from './ekranlar/Soru.js';

export type UygulamaOrtami = CepOrtami & {
  webauthn: WebAuthnOrtami;
  tarayici: TarayiciYuzeyi;
  gecmis: { pushState(veri: unknown, baslik: string, url: string): void; replaceState?(veri: unknown, baslik: string, url: string): void };
};

export type IlkEsleme = { qr: EslemeQr | null; hata: EslemeHataKodu | null };

const EKRANLAR: ReadonlySet<string> = new Set(['bugun', 'isver', 'gorevler', 'soru', 'daha', 'projeler', 'onaylar', 'ortamlar', 'ayarlar']);

function Ekran(p: { ekran: EkranAdi; taslakAnahtari: number }): ReactElement {
  switch (p.ekran) {
    case 'bugun':
      return <Bugun />;
    case 'isver':
      return <IsVer key={p.taslakAnahtari} />;
    case 'gorevler':
      return <Gorevler />;
    case 'soru':
      return <Soru />;
    case 'daha':
      return <DahaFazla />;
    case 'projeler':
      return <Projeler />;
    case 'onaylar':
      return <Onaylar />;
    case 'ortamlar':
      return <Ortamlar />;
    case 'ayarlar':
      return <Ayarlar />;
  }
}

const GOREV_ID_DESENI = /^[A-Za-z0-9._-]{1,64}$/;

/** SW'nin { t: 'bildirim.ac', ekran, gorevId } mesajından hedef; bilinmeyen ekran ya da bozuk kimlik yok sayılır. */
function swHedefi(veri: unknown): DerinBagHedefi | null {
  if (typeof veri !== 'object' || veri === null || !('t' in veri) || veri.t !== 'bildirim.ac') return null;
  const ekran = 'ekran' in veri && typeof veri.ekran === 'string' && EKRANLAR.has(veri.ekran) ? (veri.ekran as EkranAdi) : null;
  if (ekran === null) return null;
  const g = 'gorevId' in veri ? veri.gorevId : undefined;
  return typeof g === 'string' && GOREV_ID_DESENI.test(g) ? { ekran, gorevId: g } : { ekran };
}

export function Uygulama(p: { ortam: UygulamaOrtami; ilkEsleme: IlkEsleme; paylasilan?: string | null; derinBag?: DerinBagHedefi | null }): ReactElement {
  const { ortam } = p;
  const istemci = useMemo(() => new CepIstemcisi(ortam), [ortam]);
  const anlik = useSyncExternalStore(istemci.durum.abone, istemci.durum.anlik);
  const [taslak, setTaslak] = useState<IsTaslagi | null>(() => p.paylasilan == null ? null : { metin: p.paylasilan, kaynak: 'elle' });
  const [ekran, setEkran] = useState<EkranAdi>(() => {
    // Öncelik: paylaşılan taslak > derin bağ (kabukta uygulanır) > kayıtlı ekran > bugün.
    if (taslak !== null) return 'isver';
    if (p.derinBag != null) return 'bugun';
    return (ekranOku(EKRANLAR, ortam.saat()) as EkranAdi | null) ?? 'bugun';
  });
  const [taslakAnahtari, setTaslakAnahtari] = useState(0);
  const [kilitli, setKilitli] = useState<boolean | null>(null);
  // Kilit kurulu mu: değilse eşleme etkin olsa da ana ekran yerine zorunlu kurulum gösterilir.
  const [kilitVar, setKilitVar] = useState<boolean | null>(null);
  const [esleme, setEsleme] = useState<IlkEsleme>(p.ilkEsleme);
  // Derin bağlantı hedefi: kilit ya da eşleme ekranı açıkken bekler, Kabuk görününce uygulanır.
  const [bekleyen, setBekleyen] = useState<DerinBagHedefi | null>(p.derinBag ?? null);
  const [odakGorev, setOdakGorev] = useState<string | null>(null);

  // Yeni QR ile gelindiyse eski eşlemeyle bağlanılmaz; eşleme bitince (onBitti) başlar.
  const qrIleGeldi = p.ilkEsleme.qr !== null;
  useEffect(() => {
    if (!qrIleGeldi) void istemci.baslat();
    return () => istemci.durdur();
  }, [istemci, qrIleGeldi]);

  // Kilit: son başarılı açılıştan 6 saat sonra (açılışta, arka plana geçişte ve aralıklı denetim).
  useEffect(() => {
    const denetle = async () => {
      if (kilitGerekliMi(await ortam.depo.kilitAl(), ortam.saat())) setKilitli(true);
    };
    void ortam.depo.kilitAl().then((k) => {
      setKilitli(kilitGerekliMi(k, ortam.saat()));
      setKilitVar(kilitKuruluMu(k));
    });
    const gorunurluk = () => {
      if (document.visibilityState === 'hidden') void denetle();
      else istemci.onPlana();
    };
    const id = setInterval(() => void denetle(), 15_000);
    document.addEventListener('visibilitychange', gorunurluk);
    window.addEventListener('online', istemci.onPlana);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', gorunurluk);
      window.removeEventListener('online', istemci.onPlana);
    };
  }, [ortam, istemci]);

  useEffect(() => {
    const geri = (e: PopStateEvent) => {
      const durum: unknown = e.state;
      const hedef = typeof durum === 'object' && durum !== null && 'ekran' in durum ? String(durum.ekran) : 'bugun';
      setEkran(EKRANLAR.has(hedef) ? (hedef as EkranAdi) : 'bugun');
    };
    window.addEventListener('popstate', geri);
    return () => window.removeEventListener('popstate', geri);
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || typeof navigator.serviceWorker?.addEventListener !== 'function') return;
    const kap = navigator.serviceWorker;
    const mesaj = (e: MessageEvent) => {
      const h = swHedefi(e.data);
      if (h !== null) setBekleyen(h);
    };
    kap.addEventListener('message', mesaj);
    return () => kap.removeEventListener('message', mesaj);
  }, []);

  const git = useCallback(
    (e: EkranAdi, t?: IsTaslagi) => {
      setEkran(e);
      setTaslak(t ?? null);
      setTaslakAnahtari((x) => x + 1);
      ortam.gecmis.pushState({ ekran: e }, '', '/');
      document.documentElement.scrollTop = 0;
    },
    [ortam],
  );
  const odakTemizle = useCallback(() => setOdakGorev(null), []);
  const gezinme: Gezinme = useMemo(() => ({ ekran, git, taslak, odakGorev, odakTemizle }), [ekran, git, taslak, odakGorev, odakTemizle]);

  const unut = useCallback(() => {
    void istemci.unut().then(() => {
      setKilitli(false);
      setKilitVar(false);
      setTaslak(null);
      setEkran('bugun');
      ekranSil();
      setEsleme({ qr: null, hata: null });
    });
  }, [istemci]);

  const eslemeOrtami = useMemo(() => ({ depo: ortam.depo, fetch: ortam.fetch, saat: ortam.saat, kok: ortam.kok }), [ortam]);

  let govde: ReactElement;
  let kabukta = false;
  const eslemeEkrani = esleme.qr !== null || esleme.hata !== null;
  if (kilitli === null || kilitVar === null || (!anlik.hazir && !eslemeEkrani)) {
    govde = <p className="t-bos">Yükleniyor…</p>;
  } else if (kilitli) {
    govde = <Kilit depo={ortam.depo} webauthn={ortam.webauthn} saat={ortam.saat} onAcildi={() => setKilitli(false)} onUnut={unut} />;
  } else if (eslemeEkrani || anlik.eslesme === 'yok' || anlik.eslesme === 'bekliyor') {
    govde = (
      <main className="c-ana">
        <Esleme
          key={esleme.qr?.e ?? esleme.hata ?? anlik.eslesme}
          qr={esleme.qr}
          ilkHata={esleme.hata}
          bekleyenVar={esleme.qr === null && anlik.eslesme === 'bekliyor'}
          ortam={eslemeOrtami}
          onBitti={() => {
            setEsleme({ qr: null, hata: null });
            void istemci.baslat();
          }}
        />
      </main>
    );
  } else if (anlik.eslesme === 'iptal') {
    govde = (
      <main className="c-ana c-ekran">
        <Serit ton="hata" rol="alert">
          Bu cihazın erişimi Mac’ten iptal edildi. Yeniden eşlemek için yerel veriyi sil.
        </Serit>
        <button type="button" className="c-dugme c-dugme-tehlike c-dugme-genis" onClick={unut}>
          Bu cihazı unut
        </button>
      </main>
    );
  } else if (!kilitVar) {
    govde = <KilitKur depo={ortam.depo} webauthn={ortam.webauthn} onKuruldu={() => setKilitVar(true)} />;
  } else {
    kabukta = true;
    govde = (
      <>
        <UstBant />
        <main className="c-ana" id="ana">
          <Ekran ekran={ekran} taslakAnahtari={taslakAnahtari} />
        </main>
        <AltGezinme />
      </>
    );
  }

  // Kabuk görününce bekleyen hedefe gider; gorevId odak olarak Görevler ekranına kalır.
  useEffect(() => {
    if (!kabukta || bekleyen === null) return;
    git(bekleyen.ekran, taslak ?? undefined); // paylaşım taslağı kilit sonrası bildirimle silinmez
    setOdakGorev(bekleyen.gorevId ?? null);
    setBekleyen(null);
  }, [kabukta, bekleyen, git, taslak]);

  // Kabukta görünen ekranı kaydet (kilit/eşleme ekranları kaydı bozmaz).
  useEffect(() => {
    if (!kabukta) return;
    ekranYaz(ekran, ortam.saat());
    // Arka plana geçerken süreyi tazele: ekran açık kullanılırken kayıt eskimesin.
    const gizlenirken = () => {
      if (document.visibilityState === 'hidden') ekranYaz(ekran, ortam.saat());
    };
    document.addEventListener('visibilitychange', gizlenirken);
    return () => document.removeEventListener('visibilitychange', gizlenirken);
  }, [kabukta, ekran, ortam]);

  // Geri yüklenen ekran başlangıç geçmiş girdisine yazılır; Geri tuşu Bugün'e sapmasın (yeni girdi eklenmez).
  const ilkGirdi = useRef(false);
  useEffect(() => {
    if (!kabukta || ilkGirdi.current) return;
    ilkGirdi.current = true;
    ortam.gecmis.replaceState?.({ ekran }, '', '/');
  }, [kabukta, ekran, ortam]);

  return (
    <CepSaglayici istemci={istemci} gezinme={gezinme} tarayici={ortam.tarayici}>
      {govde}
    </CepSaglayici>
  );
}
