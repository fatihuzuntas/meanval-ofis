// Projeler: arama, durum, son iş, projeden yeni işe geçiş ve ÇALIŞTIR (profil seçimi).
// ÇALIŞTIR iki adımlı, PIN oturumu istemez: istek Mac'te jetonlu `calistir` kartı açar; süreç kart onayıyla başlar.
import { useId, useRef, useState, type ReactElement } from 'react';
import type { ProjeOzeti } from '@ofis/mobil-protokol';
import { useAnlik, useGezinme, useIstemci, useSimdi } from '../bilesenler/CepBaglami.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { EkranBasligi } from '../bilesenler/Kabuk.js';
import { DurumRozeti, kodMetni, tarihSaatMetni, type Ton } from '../bilesenler/Rozet.js';
import { OnayKartGorunumu } from './Onaylar.js';

/** İstek yolda: yeni ÇALIŞTIR gönderilmez. */
const YOLDA = new Set(['gonderiliyor', 'rolede']);
/** Kart açıldı: kart görünür ve karar verilmemişken kilitli. */
const KART_ACILDI = new Set(['tamam', 'zaten']);
/** Kart listesi hiç gelmezse kilidin en uzun süresi. */
const KART_BEKLEME_MS = 30_000;

const DURUM: Readonly<Record<ProjeOzeti['durum'], { etiket: string; ton: Ton }>> = {
  aktif: { etiket: 'Aktif', ton: 'iyi' },
  gecici: { etiket: 'Geçici', ton: 'surec' },
  beklemede: { etiket: 'Beklemede', ton: 'durgun' },
  arsiv: { etiket: 'Arşiv', ton: 'bilinmiyor' },
};

function Calistir(p: { proje: ProjeOzeti }): ReactElement {
  const a = useAnlik();
  const simdi = useSimdi(10_000);
  const istemci = useIstemci();
  const kimlik = useId();
  const [profil, setProfil] = useState(p.proje.profiller[0] ?? '');
  const [islemId, setIslemId] = useState<string | null>(null);
  const [kararId, setKararId] = useState<string | null>(null);
  // Gönderildiği andaki profil ve liste: ret sonrası "profil seç" ayrımı için (kayıt modunda mesaj silinir).
  const gonderim = useRef<{ profil: string | undefined; liste: string } | null>(null);
  const kartGoruldu = useRef<string | null>(null);
  const [secildiIcin, setSecildiIcin] = useState<string | null>(null);
  const kayit = islemId === null ? undefined : a.islemler[islemId];
  const karar = kararId === null ? undefined : a.islemler[kararId];
  const kart = a.onaylar?.kartlar.find((k) => k.tur === 'calistir' && k.hedefId === islemId);
  // Liste değişince seçim listede kalan bir profile düşer.
  const secili = p.proje.profiller.includes(profil) ? profil : (p.proje.profiller[0] ?? '');
  // Dokunuşla senkron kilit: hızlı çift dokunuş tek istek üretir.
  const kilit = useRef(false);
  const [gonderiliyor, setGonderiliyor] = useState(false);
  if (kart !== undefined && islemId !== null) kartGoruldu.current = islemId;
  const kararSurdu = karar === undefined || YOLDA.has(karar.durum);
  const kartBekleniyor = kartGoruldu.current === islemId
    ? kart !== undefined && kararSurdu
    : kararSurdu && kayit !== undefined && simdi - kayit.zaman < KART_BEKLEME_MS;
  const listeIzi = p.proje.profiller.join('\n');
  const profilSecilmeli = kayit?.durum === 'ret' && kayit.kod === 'calistir_hatasi' && (kayit.mesaj === 'Profil seç'
    || (gonderim.current !== null && (gonderim.current.liste !== listeIzi || gonderim.current.profil === undefined)));
  // Liste değişti: aynı opak ad başka profile denk gelebilir; kullanıcı yeniden seçene kadar gönderilmez.
  const secimBekleniyor = profilSecilmeli && p.proje.profiller.length > 1 && secildiIcin !== islemId;
  const mesgul = gonderiliyor || secimBekleniyor
    || (kayit !== undefined && (YOLDA.has(kayit.durum) || (KART_ACILDI.has(kayit.durum) && kartBekleniyor)));
  const gonder = (): void => {
    if (kilit.current || mesgul) return;
    kilit.current = true;
    setGonderiliyor(true);
    setKararId(null);
    gonderim.current = { profil: secili === '' ? undefined : secili, liste: listeIzi };
    void istemci
      .calistir(p.proje.id, secili === '' ? undefined : secili)
      .then(setIslemId, () => undefined)
      .finally(() => {
        kilit.current = false;
        setGonderiliyor(false);
      });
  };
  return (
    <div className="c-calistir">
      {p.proje.profiller.length > 1 ? (
        <>
          <label htmlFor={`${kimlik}-profil`}>Profil</label>
          <select
            id={`${kimlik}-profil`}
            value={secimBekleniyor ? '' : secili}
            onChange={(e) => {
              setProfil(e.target.value);
              setSecildiIcin(islemId);
            }}
          >
            {secimBekleniyor ? <option value="" disabled>Profil seçin</option> : null}
            {p.proje.profiller.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </>
      ) : null}
      <button
        type="button"
        className="c-dugme c-dugme-ana"
        disabled={mesgul}
        onClick={gonder}
      >
        <Ikon ad="oynat" /> ÇALIŞTIR
      </button>
      {a.mac.cevrimici ? null : <p className="t-meta">Mac çevrimdışıyken ÇALIŞTIR kuyrukta yürütülmez.</p>}
      {karar !== undefined ? (
        karar.durum === 'tamam' || karar.durum === 'zaten' ? (
          <DurumRozeti ton="iyi" etiket={karar.mesaj === 'Başlatıldı' ? 'Mac’te başlatıldı' : (karar.mesaj ?? 'Karar işlendi')} />
        ) : karar.durum === 'gonderiliyor' || karar.durum === 'rolede' ? (
          <DurumRozeti ton="durgun" ikon="saat" etiket="Karar gönderildi; Mac yanıtı bekleniyor" />
        ) : (
          <DurumRozeti ton="hata" etiket={kodMetni(karar.kod) ?? 'Başlatılamadı'} />
        )
      ) : kayit === undefined ? null : kayit.durum === 'tamam' || kayit.durum === 'zaten' ? (
        kart === undefined ? (
          <DurumRozeti ton="durgun" ikon="saat" etiket="Onay kartı yok (süresi dolmuş olabilir)" />
        ) : (
          <OnayKartGorunumu k={kart} simdi={simdi} onKarar={setKararId} />
        )
      ) : kayit.durum === 'gonderiliyor' || kayit.durum === 'rolede' ? (
        <DurumRozeti ton="durgun" ikon="saat" etiket="İstek gönderildi" />
      ) : profilSecilmeli ? (
        <DurumRozeti ton="uyari" etiket="Profil seç" />
      ) : (
        <DurumRozeti ton="hata" etiket={kodMetni(kayit.kod) ?? 'Başlatılamadı'} />
      )}
    </div>
  );
}

function ProjeKarti(p: { proje: ProjeOzeti }): ReactElement {
  const { git } = useGezinme();
  const [acik, setAcik] = useState(false);
  const d = DURUM[p.proje.durum];
  return (
    <article className="c-kart">
      <div className="c-kart-ust">
        <h3 className="c-kart-baslik t-kesik">{p.proje.ad === '' ? p.proje.id : p.proje.ad}</h3>
        <DurumRozeti ton={d.ton} etiket={d.etiket} />
      </div>
      {p.proje.kurum === undefined || p.proje.kurum === '' ? null : <p className="t-meta">{p.proje.kurum}</p>}
      {p.proje.sonIs === undefined ? null : (
        <p className="t-meta">
          Son iş: {p.proje.sonIs.durum} · {tarihSaatMetni(p.proje.sonIs.zaman)}
        </p>
      )}
      <div className="c-eylemler">
        <button type="button" className="c-dugme" onClick={() => git('isver', { metin: '', projeId: p.proje.id, kaynak: 'elle' })}>
          <Ikon ad="gonder" /> İş ver
        </button>
        <button type="button" className="c-dugme" aria-expanded={acik} onClick={() => setAcik((x) => !x)}>
          <Ikon ad="oynat" /> Çalıştır…
        </button>
      </div>
      {acik ? <Calistir proje={p.proje} /> : null}
    </article>
  );
}

export function Projeler(): ReactElement {
  const a = useAnlik();
  const kimlik = useId();
  const [arama, setArama] = useState('');
  const liste = a.projeler?.projeler ?? [];
  const aranan = arama.trim().toLocaleLowerCase('tr');
  const suzulmus = liste.filter(
    (p) =>
      aranan === '' ||
      p.ad.toLocaleLowerCase('tr').includes(aranan) ||
      p.id.toLocaleLowerCase('tr').includes(aranan) ||
      (p.kurum ?? '').toLocaleLowerCase('tr').includes(aranan),
  );
  return (
    <div className="c-ekran">
      <EkranBasligi baslik="Projeler" geri="daha" />
      <label htmlFor={`${kimlik}-ara`} className="t-sr">
        Proje ara
      </label>
      <input
        id={`${kimlik}-ara`}
        type="search"
        className="c-arama"
        placeholder="Proje ara"
        value={arama}
        onChange={(e) => setArama(e.target.value)}
      />
      {liste.length === 0 ? (
        <p className="t-bos">Proje listesi henüz eşitlenmedi.</p>
      ) : suzulmus.length === 0 ? (
        <p className="t-bos">Eşleşen proje yok.</p>
      ) : (
        <ul className="c-kartlar">
          {suzulmus.map((p) => (
            <li key={p.id}>
              <ProjeKarti proje={p} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
