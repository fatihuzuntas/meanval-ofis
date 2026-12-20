// Yönetici (root) komut kartları: komut kısaltmasız gösterilir, onay iki adımlı ve yeniden doğrulamalıdır ("Hepsini onayla" yok).
// Kayıt modunda seçici boş döner; bölüm de hiç çizilmez.
import { useEffect, useId, useState, type ReactElement } from 'react';
import type { YoneticiIstegi, YoneticiSonucu } from '@ofis/mobil-protokol';
import type { KilitAyari } from '../cekirdek/depo.js';
import { PIN_UZUNLUK, tarayiciWebAuthn } from '../cekirdek/kilit.js';
import {
  fazlaIstekler, gorunenRozetler, imzaAlanlariAyniMi, kalanSaniye, yoneticiIstekleri,
} from '../cekirdek/yonetici.js';
import { gecersizlikNedeni, type GecersizlikNedeni, type OnaySonucu } from '../cekirdek/yoneticiGonder.js';
import { useAnlik, useIstemci, useSimdi } from '../bilesenler/CepBaglami.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { Bolum } from '../bilesenler/Kabuk.js';
import { DurumRozeti, IslemDurumu, saatMetni, type Ton } from '../bilesenler/Rozet.js';

export const FAZLA_ISTEK_METNI = 'Çok fazla istek: aynı anda en çok 3 yönetici isteği onaylanabilir. Yalnız reddedebilirsin.';
export const ISTEK_DEGISTI_METNI = 'İstek değişti, yeniden incele.';

export const ROZET_ETIKETI: Readonly<Record<YoneticiIstegi['rozetler'][number], string>> = {
  kalici_silme: 'Kalıcı silme',
  uzak_betik: 'Uzak betik',
  kullanici_yurutulebilir: 'Kullanıcıya ait program',
  guven_capasi: 'Güven ayarı',
  ag: 'Ağ erişimi',
};

const GECERSIZ_METNI: Readonly<Record<GecersizlikNedeni, string>> = {
  bitmis: 'Bu istek zaten sonuçlandı.',
  suresi_doldu: 'İsteğin süresi doldu; onaylanamaz.',
  sure_uzun: 'İsteğin bitiş zamanı 150 saniyeden ileride; onaylanamaz.',
  komut: 'Komut geçersiz karakter içeriyor; onaylanamaz.',
  cwd: 'Çalışma dizini geçersiz; onaylanamaz.',
};

const SONUC_ETIKETI: Readonly<Record<YoneticiSonucu['durum'], { etiket: string; ton: Ton }>> = {
  tamam: { etiket: 'Tamamlandı', ton: 'iyi' },
  hata: { etiket: 'Hata ile bitti', ton: 'hata' },
  reddedildi: { etiket: 'Reddedildi', ton: 'durgun' },
  suresi_doldu: { etiket: 'Süre doldu', ton: 'uyari' },
};

/** Onay sonucunu kullanıcıya gösterilecek metne çevirir; gönderildiyse null. */
export function onayHataMetni(s: OnaySonucu): string | null {
  switch (s.sonuc) {
    case 'gonderildi': return null;
    case 'kilit_yok': return 'Önce Ayarlar’dan uygulama kilidi (PIN/Face ID) kur.';
    case 'anahtar_yok': return 'Önce Ayarlar > Yönetici’den anahtar üret.';
    case 'gecersiz': return GECERSIZ_METNI[s.neden];
    case 'dogrulanamadi':
      if (s.pin?.sonuc === 'yanlis') return `PIN yanlış. Kalan deneme: ${s.pin.kalan}.`;
      if (s.pin?.sonuc === 'bekle') return `Çok fazla yanlış deneme. ${saatMetni(s.pin.beklemeBitis)}’e kadar bekle.`;
      return 'Doğrulanamadı. Yeniden dene.';
  }
}

function Sonuc(p: { sonuc: YoneticiSonucu }): ReactElement {
  const e = SONUC_ETIKETI[p.sonuc.durum];
  const satirlar = p.sonuc.sonSatirlar ?? [];
  return (
    <div className="c-sonuc">
      <div className="c-kart-ust">
        <DurumRozeti ton={e.ton} etiket={e.etiket} />
        {p.sonuc.cikisKodu === undefined ? null : <span className="t-meta">Çıkış kodu: {p.sonuc.cikisKodu}</span>}
      </div>
      {satirlar.length === 0 ? null : (
        <pre className="c-yonetici-komut c-yonetici-cikti" aria-label="Çıktı" tabIndex={0}>{satirlar.slice(-20).join('\n')}</pre>
      )}
    </div>
  );
}

/** İki adımlı onay: yeniden doğrulama (PIN ya da WebAuthn) ve imza. */
function OnayAdimi(p: { istek: YoneticiIstegi; onGonderildi: (islemId: string) => void; onVazgec: () => void }): ReactElement {
  const istemci = useIstemci();
  const kimlik = useId();
  const [kilit, setKilit] = useState<KilitAyari | null>(null);
  const [pin, setPin] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  useEffect(() => void istemci.depo.kilitAl().then(setKilit), [istemci]);
  const webauthn = kilit?.yontem === 'webauthn';
  const pinKipi = kilit?.yontem === 'pin';

  async function gonder(): Promise<void> {
    if (mesgul) return;
    setMesgul(true);
    setHata(null);
    try {
      const s = await istemci.yonetici.onayla(p.istek, webauthn ? { webauthn: tarayiciWebAuthn() } : { pin });
      const metin = onayHataMetni(s);
      if (s.sonuc === 'gonderildi') p.onGonderildi(s.islemId);
      else setHata(metin);
    } catch {
      setHata('Onay gönderilemedi. Yeniden dene.');
    } finally {
      setPin('');
      setMesgul(false);
    }
  }

  return (
    <div className="c-yonetici-onay">
      <p className="c-govde"><strong>Root olarak çalıştırılacak. Emin misin?</strong></p>
      {pinKipi ? (
        <div className="c-form">
          <label htmlFor={`${kimlik}-pin`}>Uygulama PIN’i</label>
          <input
            id={`${kimlik}-pin`}
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={8}
            value={pin}
            onChange={(e) => { setPin(e.target.value.replace(/[^0-9]/g, '')); setHata(null); }}
          />
        </div>
      ) : null}
      <div className="c-eylemler">
        <button
          type="button"
          className="c-dugme c-dugme-ana"
          disabled={mesgul || kilit === null || (pinKipi && pin.length < PIN_UZUNLUK)}
          onClick={() => void gonder()}
        >
          <Ikon ad="kilit" /> {webauthn ? 'Evet, parmak izi ile onayla' : 'Evet, PIN ile onayla'}
        </button>
        <button type="button" className="c-dugme" disabled={mesgul} onClick={p.onVazgec}>Vazgeç</button>
      </div>
      {hata === null ? null : <p className="t-meta" role="alert">{hata}</p>}
    </div>
  );
}

export function YoneticiKarti(p: { istek: YoneticiIstegi; simdi: number; fazla?: boolean }): ReactElement {
  const { simdi } = p;
  const istemci = useIstemci();
  const a = useAnlik();
  // "Onayla"ya ilk dokunuşta imza alanları dondurulur; ekran ve imza dondurulmuş halden kurulur.
  const [donmus, setDonmus] = useState<YoneticiIstegi | null>(null);
  const [degisti, setDegisti] = useState(false);
  const [islemId, setIslemId] = useState<string | null>(null);
  const [hata, setHata] = useState(false);
  // Güncel istek imza alanlarında saparsa onay adımı aynı çizimde kapanır (PIN alanı sökülür, temizlenir).
  const sapti = donmus !== null && !imzaAlanlariAyniMi(donmus, p.istek);
  useEffect(() => {
    if (!sapti) return;
    setDonmus(null);
    setDegisti(true);
  }, [sapti]);
  // İmza alanları dondurulmuş halden, sonuç gibi imza dışı alanlar güncel istekten gösterilir.
  const d = donmus !== null && !sapti ? donmus : null;
  const istek: YoneticiIstegi = d === null ? p.istek : {
    ...p.istek, komut: d.komut, cwd: d.cwd, nonce: d.nonce, sureSn: d.sureSn, bitis: d.bitis, makineId: d.makineId, istekId: d.istekId,
  };
  const kalan = kalanSaniye(istek, simdi);
  const bitmis = istek.sonuc !== undefined;
  const fazla = p.fazla === true;
  const neden = gecersizlikNedeni(istek, simdi);
  const onaylanabilir = neden === null && !fazla;
  const gonderildi = islemId !== null;
  const rozetler = gorunenRozetler(istek);

  async function reddet(): Promise<void> {
    setHata(false);
    try {
      setIslemId(await istemci.yonetici.reddet(p.istek));
    } catch {
      setHata(true);
    }
  }

  return (
    <article className="c-kart" data-etki="yuksek">
      <div className="c-kart-ust">
        <DurumRozeti ton="hata" ikon="kalkan" etiket="Root" />
        {istek.dogrulanmis ? (
          <DurumRozeti ton="iyi" etiket={istek.isteyen} />
        ) : (
          <DurumRozeti ton="uyari" etiket="Bağımsız oturum — doğrulanmamış" />
        )}
        <span className="t-meta">Mac’in beyanı</span>
      </div>
      <h3 className="c-kart-baslik">Yönetici (root) komutu</h3>
      {istek.dogrulanmis ? null : <p className="t-meta">İsteyen (beyan): {istek.isteyen}</p>}
      <p className="t-meta">Dizin: <span className="t-kesik">{istek.cwd}</span></p>
      <pre className="c-yonetici-komut" aria-label="Komut" tabIndex={0}>{istek.komut}</pre>
      {rozetler.length === 0 ? null : (
        <ul className="c-kart-ust" style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="Riskler">
          {rozetler.map((r) => (
            <li key={r}><DurumRozeti ton="uyari" etiket={ROZET_ETIKETI[r]} /></li>
          ))}
        </ul>
      )}
      <p className="t-meta">
        En çok {istek.sureSn} sn çalışır.
        {bitmis ? null : (
          <>
            {' '}
            <span className="c-saat" aria-live={kalan <= 10 && kalan > 0 ? 'polite' : 'off'}>
              {kalan > 0 ? `Kalan: ${kalan} sn` : 'Süre doldu'}
            </span>
          </>
        )}
      </p>
      {istek.sonuc === undefined ? null : <Sonuc sonuc={istek.sonuc} />}
      {degisti && !gonderildi ? <p className="t-meta" role="alert">{ISTEK_DEGISTI_METNI}</p> : null}
      {bitmis || gonderildi ? null : (
        <>
          {d !== null && onaylanabilir ? (
            <OnayAdimi istek={d} onGonderildi={setIslemId} onVazgec={() => setDonmus(null)} />
          ) : (
            <div className="c-eylemler">
              {onaylanabilir ? (
                <button type="button" className="c-dugme c-dugme-ana" onClick={() => { setDegisti(false); setDonmus({ ...p.istek }); }}>
                  <Ikon ad="onay" /> Onayla
                </button>
              ) : null}
              <button type="button" className="c-dugme c-dugme-tehlike" onClick={() => void reddet()}>
                <Ikon ad="carpi" /> Reddet
              </button>
            </div>
          )}
          {fazla ? <p className="t-meta" role="status">{FAZLA_ISTEK_METNI}</p> : null}
          {fazla || neden === null ? null : <p className="t-meta" role="status">{GECERSIZ_METNI[neden]} Yalnız reddedebilirsin.</p>}
        </>
      )}
      {gonderildi ? <IslemDurumu kayit={a.islemler[islemId]} tamamEtiketi="Karar Mac’te işlendi" /> : null}
      {hata ? <p className="t-meta" role="alert">İstek gönderilemedi.</p> : null}
    </article>
  );
}

function Kartlar(p: { istekler: YoneticiIstegi[] }): ReactElement {
  const simdi = useSimdi(1000);
  const fazla = fazlaIstekler(p.istekler, simdi);
  return (
    <Bolum baslik="Yönetici komutları" ikon="kalkan">
      <ul className="c-kartlar">
        {p.istekler.map((i) => (
          <li key={i.istekId}>
            <YoneticiKarti istek={i} simdi={simdi} fazla={fazla.has(i.istekId)} />
          </li>
        ))}
      </ul>
    </Bolum>
  );
}

/** Onaylar ekranının üst bölümü; istek yoksa (kayıt modu dahil) hiçbir şey çizmez ve saat kurmaz. */
export function YoneticiKartlari(): ReactElement | null {
  const istekler = yoneticiIstekleri(useAnlik());
  return istekler.length === 0 ? null : <Kartlar istekler={istekler} />;
}
