// Görev kartı canlı akışı: terminaldeki Claude Code gibi kronolojik satırlar (yalnız `akisTurleri.ts` tipleri).
// Metin düz metindir; HTML/Markdown yorumlanmaz. Anlam ikon + metinle verilir, renk tek başına taşımaz.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AKIS_EN_DERIN, AKIS_GORUNEN_SATIR, type AkisSatiri, type AracDurumu, type OnayDurumu } from './akisTurleri.js';
import { YAPILACAK_IKONLARI } from './kosuBilgisi.js';
import './gorevAkisi.css';

/** Kısa görünümde uzun metnin en çok satır ve karakteri. */
const KISA_SATIR = 8;
const KISA_KARAKTER = 800;
/** Dibe bu kadar piksel yakınsa kullanıcı "dipte" sayılır. */
const DIP_PAYI = 8;
const GIZLI = '(gizli)';

export interface GorevAkisiOzellikleri {
  satirlar: readonly AkisSatiri[];
  kayitModu: boolean;
  tumunuIste?: () => void;
  tumuYukleniyor?: boolean;
  toplamBilinen?: number;
  /** Yüklü geçmişle canlı tampon arasında boşluk: tümü açıkken geçmiş yeniden istenir. */
  gecmisBayat?: boolean;
}

/** Satır anahtarı: `done.soru` satırı `kosu/bitti` ile aynı `id`'yi taşır, `tur` ayırır. */
export function satirAnahtari(s: AkisSatiri): string {
  return `${s.tur}:${s.id}`;
}

/** Açılıp kapanınca içerik boyu değişir; kap dip durumunu yeniden ölçer. */
type Olcul = () => void;

const ARAC_DURUM: Readonly<Record<AracDurumu, string>> = {
  suruyor: 'sürüyor',
  tamam: 'tamam',
  basarisiz: 'başarısız',
  reddedildi: 'reddedildi',
};

const ONAY_DURUM: Readonly<Record<OnayDurumu, string>> = {
  bekliyor: 'onay bekliyor',
  izin: 'izin verildi',
  ret: 'reddedildi',
  uzak: "claude.ai'de cevaplandı",
};

const KOSU_OLAY: Readonly<Record<'basladi' | 'bitti' | 'hata' | 'kesildi', { ikon: string; etiket: string }>> = {
  basladi: { ikon: '▸', etiket: 'Koşu başladı' },
  bitti: { ikon: '■', etiket: 'Koşu bitti' },
  hata: { ikon: '✗', etiket: 'Koşu hata ile bitti' },
  kesildi: { ikon: '◼', etiket: 'Koşu kesildi' },
};

const NOT_SEVIYE: Readonly<Record<'bilgi' | 'uyari' | 'hata', { ikon: string; etiket: string }>> = {
  bilgi: { ikon: '·', etiket: 'Bilgi' },
  uyari: { ikon: '⚠', etiket: 'Uyarı' },
  hata: { ikon: '✗', etiket: 'Hata' },
};

/** Süre: 1 sn altı "0,4 sn", dakika altı "12 sn", üstü "1 dk 12 sn" / "1 sa 3 dk". */
function sureMetni(ms: number): string {
  if (ms < 1000) return `${(Math.max(ms, 0) / 1000).toFixed(1).replace('.', ',')} sn`;
  const sn = Math.round(ms / 1000);
  if (sn < 60) return `${sn} sn`;
  const dk = Math.floor(sn / 60);
  if (dk < 60) return sn % 60 === 0 ? `${dk} dk` : `${dk} dk ${sn % 60} sn`;
  return dk % 60 === 0 ? `${Math.floor(dk / 60)} sa` : `${Math.floor(dk / 60)} sa ${dk % 60} dk`;
}

/** Uzun metnin kısa hâli; kısaltma gerekmiyorsa null. */
function kisalt(metin: string): string | null {
  const satirlar = metin.split('\n');
  if (satirlar.length <= KISA_SATIR && metin.length <= KISA_KARAKTER) return null;
  return satirlar.slice(0, KISA_SATIR).join('\n').slice(0, KISA_KARAKTER);
}

function DuzMetin({ metin, olcul }: { metin: string; olcul?: Olcul }) {
  const [acik, setAcik] = useState(false);
  const ilk = useRef(true);
  // Yalnız aç/kapa sonrası (ilk çizimde değil): içerik büyüdü, dipte bayrağı bayat kalmasın.
  useLayoutEffect(() => {
    if (ilk.current) {
      ilk.current = false;
      return;
    }
    olcul?.();
  }, [acik]);
  if (metin === '') return <span className="akis-gizli">{GIZLI}</span>;
  const kisa = kisalt(metin);
  if (kisa === null) return <span className="akis-duz">{metin}</span>;
  return (
    <>
      <span className="akis-duz">{acik ? metin : `${kisa}…`}</span>
      <button type="button" className="ikincil kucuk akis-devam" aria-expanded={acik} onClick={() => setAcik(!acik)}>
        {acik ? 'kısalt' : 'devamı'}
      </button>
    </>
  );
}

function Im({ ikon }: { ikon: string }) {
  return <span className="akis-im" aria-hidden="true">{ikon}</span>;
}

function Alt({ children }: { children: ReactNode }) {
  return (
    <div className="akis-alt">
      <span className="akis-im" aria-hidden="true">⎿</span>
      <span className="akis-alt-icerik">{children}</span>
    </div>
  );
}

function AracSatiri({ s }: { s: Extract<AkisSatiri, { tur: 'arac' }> }) {
  const parcalar = [ARAC_DURUM[s.durum]];
  if (s.sureMs !== null) parcalar.push(sureMetni(s.sureMs));
  if (s.ilerleme !== null && s.ilerleme !== '') parcalar.push(s.ilerleme);
  return (
    <>
      <div className="akis-bas">
        <Im ikon="⏺" />
        <span className="akis-govde">
          {s.ad === '' ? <span className="akis-gizli">{GIZLI}</span> : <span className="akis-arac-ad">{s.ad}</span>}
          {s.ad !== '' && (s.ozet === '' ? <span className="akis-gizli">({GIZLI})</span> : <span className="akis-arac-ozet">({s.ozet})</span>)}
          {s.akisAdi !== null && s.akisAdi !== '' && <span className="rozet gri akis-rozet" title="İş akışı">{s.akisAdi}</span>}
        </span>
      </div>
      <Alt><span className="akis-durum">{parcalar.join(' · ')}</span></Alt>
    </>
  );
}

function SatirIcerigi({ s, olcul }: { s: AkisSatiri; olcul: Olcul }) {
  switch (s.tur) {
    case 'kosu': {
      const k = KOSU_OLAY[s.olay];
      return (
        <div className="akis-bas">
          <Im ikon={k.ikon} />
          <span className="akis-govde">{k.etiket}{s.metin !== '' && <span className="akis-soluk"> · {s.metin}</span>}</span>
        </div>
      );
    }
    case 'metin':
      return <div className="akis-bas"><Im ikon="⏺" /><span className="akis-govde"><DuzMetin metin={s.metin} olcul={olcul} /></span></div>;
    case 'dusunce':
      return (
        <div className="akis-bas">
          <Im ikon="✻" />
          <span className="akis-govde"><span className="akis-sr">Düşünce: </span><DuzMetin metin={s.metin} olcul={olcul} /></span>
        </div>
      );
    case 'arac':
      return <AracSatiri s={s} />;
    case 'yapilacak':
      return (
        <>
          <div className="akis-bas"><Im ikon="⏺" /><span className="akis-govde akis-arac-ad">Yapılacaklar</span></div>
          {s.degisenler.map((d, i) => {
            const y = YAPILACAK_IKONLARI[d.durum];
            return (
              <Alt key={i}>
                <span className={`akis-madde ${d.durum}`}>
                  <span aria-hidden="true">{y.ikon} </span><span className="akis-sr">{y.etiket}: </span>
                  {d.metin === '' ? <span className="akis-gizli">{GIZLI}</span> : d.metin}
                </span>
              </Alt>
            );
          })}
        </>
      );
    case 'onay':
      return (
        <>
          <div className="akis-bas">
            <Im ikon="⚠" />
            <span className="akis-govde">Onay: {s.ozet === '' ? <span className="akis-gizli">{GIZLI}</span> : s.ozet}</span>
          </div>
          <Alt><span className="akis-durum">{ONAY_DURUM[s.durum]}</span></Alt>
        </>
      );
    case 'soru':
      return (
        <>
          {s.soru.sorular.map((q, i) => (
            <div key={i} className="akis-soru-tek">
              <div className="akis-bas">
                <Im ikon="?" />
                <span className="akis-govde">
                  {q.baslik !== undefined && q.baslik !== '' && <span className="akis-arac-ad">{q.baslik}: </span>}
                  {q.soru === '' ? <span className="akis-gizli">{GIZLI}</span> : q.soru}
                  {q.coklu && <span className="akis-soluk"> (çoklu seçim)</span>}
                </span>
              </div>
              {q.secenekler.map((o, j) => (
                <Alt key={j}>
                  <span aria-hidden="true">{q.coklu ? '☐' : '○'} </span>{o.etiket}
                  {o.aciklama !== undefined && o.aciklama !== '' && <span className="akis-soluk"> — {o.aciklama}</span>}
                </Alt>
              ))}
            </div>
          ))}
        </>
      );
    case 'not': {
      const n = NOT_SEVIYE[s.seviye];
      return (
        <div className="akis-bas">
          <Im ikon={n.ikon} />
          <span className="akis-govde">
            <span className="akis-sr">{n.etiket}: </span>
            {s.metin === '' ? <span className="akis-gizli">{GIZLI}</span> : <span className="akis-duz">{s.metin}</span>}
          </span>
        </div>
      );
    }
  }
}

function satirSinifi(s: AkisSatiri): string {
  const derinlik = Math.min(Math.max(Math.trunc(s.derinlik), 0), AKIS_EN_DERIN);
  const ek = s.tur === 'arac' ? ` akis-durum-${s.durum}`
    : s.tur === 'onay' ? ` akis-onay-${s.durum}`
      : s.tur === 'not' ? ` akis-not-${s.seviye}`
        : s.tur === 'kosu' ? ` akis-kosu-${s.olay}` : '';
  return `akis-satir akis-${s.tur} akis-d${derinlik}${ek}`;
}

/** Daraltılmış pencere: donmuş başlangıç satırı varsa oradan sona, yoksa son N satır. */
function pencere(satirlar: readonly AkisSatiri[], donmus: string | null): readonly AkisSatiri[] {
  const i = donmus === null ? -1 : satirlar.findIndex((s) => satirAnahtari(s) === donmus);
  return i >= 0 ? satirlar.slice(Math.min(i, Math.max(satirlar.length - AKIS_GORUNEN_SATIR, 0))) : satirlar.slice(-AKIS_GORUNEN_SATIR);
}

export function GorevAkisi({ satirlar, kayitModu, tumunuIste, tumuYukleniyor = false, toplamBilinen, gecmisBayat = false }: GorevAkisiOzellikleri) {
  const [tumu, setTumu] = useState(false);
  const [yukarida, setYukarida] = useState(false);
  // Yukarı kaydırılmışken pencere başı donar: yeni satır okunan satırı DOM'dan sökmez.
  const [donmus, setDonmus] = useState<string | null>(null);
  const kap = useRef<HTMLDivElement>(null);
  const dipte = useRef(true);

  // Yeni satırda: kullanıcı dipteyse dibe kal; yukarı çıktıysa konuma dokunma. Yalnız kap kayar, sayfa değil.
  useLayoutEffect(() => {
    const el = kap.current;
    if (el !== null && dipte.current) el.scrollTop = el.scrollHeight;
  }, [satirlar, tumu, donmus]);

  // Tümü açıkken canlı tampon geçmişin kesitini geçtiyse aradaki olaylar yeniden çekilir.
  useEffect(() => {
    if (tumu && gecmisBayat) tumunuIste?.();
  }, [tumu, gecmisBayat, tumunuIste]);

  if (kayitModu) return <p className="gorev-akisi-kayit ipucu">Kayıt modunda akış gizli</p>;
  // Geçmiş istenebiliyorsa tamponda satır kalmasa da düğme görünür (tampondan düşen görev).
  if (satirlar.length === 0 && !tumuYukleniyor && tumunuIste === undefined) return null;

  const toplam = Math.max(toplamBilinen ?? 0, satirlar.length);
  const gorunen = tumu ? satirlar : pencere(satirlar, donmus);
  // Gerçek geçmiş boyu bilinmiyorsa sayı yazılmaz (tampondaki satır sayısı yanıltır).
  const etiket = tumunuIste !== undefined && toplamBilinen === undefined ? 'Tümünü göster' : `Tümünü göster (${toplam})`;

  const kaydirildi = () => {
    const el = kap.current;
    if (el === null) return;
    const dip = el.scrollHeight - el.scrollTop - el.clientHeight <= DIP_PAYI;
    dipte.current = dip;
    setYukarida(!dip);
    const bas = gorunen[0];
    if (dip) setDonmus(null);
    else if (!tumu && bas !== undefined) setDonmus((d) => d ?? satirAnahtari(bas));
  };
  const sonaGit = () => {
    const el = kap.current;
    if (el === null) return;
    el.scrollTop = el.scrollHeight;
    dipte.current = true;
    setYukarida(false);
    setDonmus(null);
  };
  const tumunuAc = () => {
    setTumu(true);
    setDonmus(null);
    tumunuIste?.();
  };
  const daralt = () => {
    setTumu(false);
    setDonmus(null);
  };

  return (
    <section className="gorev-akisi" aria-label="Görev akışı">
      {(toplam > AKIS_GORUNEN_SATIR || tumu || tumunuIste !== undefined) && (
        <div className="akis-ust">
          {tumu
            ? <button type="button" className="ikincil kucuk" onClick={daralt}>Daralt</button>
            : <button type="button" className="ikincil kucuk" onClick={tumunuAc}>{etiket}</button>}
          {tumu && tumuYukleniyor && <span className="akis-soluk" role="status">Geçmiş yükleniyor…</span>}
          {tumu && !tumuYukleniyor && satirlar.length === 0 && <span className="akis-soluk">Kayıtlı akış yok</span>}
        </div>
      )}
      {satirlar.length > 0 && (
        // Tümü açıkken eski satırlar başa eklenir: canlı bölge susar, geçmiş yeni gelmiş gibi okunmaz.
        <div
          ref={kap}
          className="akis-log"
          role="log"
          aria-live={tumu ? 'off' : 'polite'}
          aria-relevant="additions"
          aria-label="Görev akışı satırları"
          aria-busy={tumuYukleniyor}
          tabIndex={0}
          onScroll={kaydirildi}
        >
          <ol className="akis-liste">
            {gorunen.map((s) => <li key={satirAnahtari(s)} className={satirSinifi(s)}><SatirIcerigi s={s} olcul={kaydirildi} /></li>)}
          </ol>
        </div>
      )}
      {yukarida && <button type="button" className="kucuk akis-sona" onClick={sonaGit}>En sona git ↓</button>}
    </section>
  );
}
