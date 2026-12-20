// Bugün > Yapılacaklar: yerel öğe (Yaptım, Yarına), Google görevi (Tamamla; satıra dokununca düzenle/sil),
// bugün tamamlanan Google görevleri (Geri al) ve görev ekleme formu.
import { useEffect, useState, type ReactElement } from 'react';
import type { BugunPaketi, IslemKaydi } from '../cekirdek/durum.js';
import { useAnlik, useIstemci } from '../bilesenler/CepBaglami.js';
import type { GorevAlanlari } from '../bilesenler/CepIstemcisi.js';
import { GorevDuzenleFormu } from '../bilesenler/GorevDuzenleFormu.js';
import { GorevEkleFormu } from '../bilesenler/GorevEkleFormu.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { DurumRozeti, IslemDurumu } from '../bilesenler/Rozet.js';
import { grubu, metin, saatiGectiMi, vadeMetni, type Grup, type Yapilacak } from './bugunYardimci.js';

const GRUP_SIRASI: readonly Grup[] = ['Gecikti', 'Bugün', 'Yaklaşan', 'Tarihsiz'];
// Bu durumlarda işlem bitmiş sayılır; düğme yeniden etkinleşir.
const SERBEST: ReadonlySet<IslemKaydi['durum']> = new Set(['ret', 'belirsiz', 'suresi_doldu']);
// Düzenleme ve silme için: yalnız yolda olan işlem yeni gönderimi engeller.
const YOLDA: ReadonlySet<IslemKaydi['durum']> = new Set(['gonderiliyor', 'rolede']);

// Kilitler ekran sökülüp takılınca da sürsün diye istemci başına tutulur: `id:revizyon` -> işlem kimliği.
const KILITLER = new WeakMap<object, Map<string, string | null>>();
function kilitHaritasi(istemci: object): Map<string, string | null> {
  let m = KILITLER.get(istemci);
  if (m === undefined) {
    m = new Map();
    KILITLER.set(istemci, m);
  }
  return m;
}
const kilitAnahtari = (y: Yapilacak): string => `${y.id}:${y.revizyon ?? ''}`;

type Gonder = (y: Yapilacak, gonder: () => Promise<string>) => void;

/** Google görevi satırı: gövdeye dokununca düzenleme alanı açılır; Tamamla ortak kilitle gider. */
function GoogleSatiri(p: { y: Yapilacak; baslik: string; meta: ReactElement; kilitli: boolean; tamamla: () => void; devreDisi: boolean; hassas: boolean }): ReactElement {
  const istemci = useIstemci();
  const a = useAnlik();
  const [acik, setAcik] = useState(false);
  const [islem, setIslem] = useState<{ id: string; etiket: string } | null>(null);
  const kayit = islem === null ? undefined : a.islemler[islem.id];
  const yolda = islem !== null && (kayit === undefined || YOLDA.has(kayit.durum));
  const gonder = (is: Promise<string>, etiket: string): void => {
    setAcik(false);
    setIslem({ id: '', etiket });
    is.then((id) => setIslem({ id, etiket }), () => setIslem(null));
  };
  const baslikGorunur = p.y.sinif === 'is' || p.hassas;
  return (
    <li className="c-satir c-satir-acilir">
      <button type="button" className="c-satir-govde c-satir-dugme" aria-expanded={acik} onClick={() => setAcik((x) => !x)}>
        <span className="t-kesik">{p.baslik}</span>
        {p.meta}
        <IslemDurumu kayit={kayit} tamamEtiketi={islem?.etiket} />
      </button>
      <div className="c-eylemler">
        <button type="button" className="c-dugme" disabled={p.kilitli || yolda} onClick={p.tamamla}>
          <Ikon ad="onay" /> Tamamla
        </button>
      </div>
      {acik ? (
        <GorevDuzenleFormu
          y={p.y}
          baslikGorunur={baslikGorunur}
          devreDisi={p.devreDisi || yolda}
          kaydet={(alanlar: GorevAlanlari) => gonder(istemci.gorevGuncelle(p.y.id, alanlar), 'Kaydedildi')}
          sil={() => gonder(istemci.gorevSil(p.y.id), 'Silindi')}
          kapat={() => setAcik(false)}
        />
      ) : null}
    </li>
  );
}

/** Bugün tamamlanan Google görevleri: soluk liste, her birinde Geri al. */
function Tamamlananlar(p: { ogeler: Yapilacak[]; hassas: boolean; devreDisi: boolean; geriAl: (y: Yapilacak) => Promise<string> }): ReactElement | null {
  const a = useAnlik();
  const [islemler, setIslemler] = useState<Readonly<Record<string, string>>>({});
  // Listeden çıkan (geri alınan) görevin rozeti silinir: yeniden tamamlanınca eski "Geri alındı" görünmesin.
  const kimlikler = p.ogeler.map((y) => y.id).join('\n');
  useEffect(() => {
    const var_ = new Set(kimlikler.split('\n'));
    setIslemler((m) => (Object.keys(m).every((k) => var_.has(k)) ? m : Object.fromEntries(Object.entries(m).filter(([k]) => var_.has(k)))));
  }, [kimlikler]);
  if (p.ogeler.length === 0) return null;
  return (
    <section>
      <h4 className="t-meta">Bugün tamamlananlar</h4>
      <ul className="c-liste">
        {p.ogeler.map((y) => {
          const islemId = islemler[y.id];
          const kayit = islemId === undefined ? undefined : a.islemler[islemId];
          const yolda = islemId !== undefined && (kayit === undefined || YOLDA.has(kayit.durum));
          return (
            <li key={y.id} className="c-satir c-satir-bitti">
              <div className="c-satir-govde">
                <s className="t-kesik">{metin(y.sinif, p.hassas, y.baslik, 'Görev (ayrıntı gizli)')}</s>
                <IslemDurumu kayit={kayit} tamamEtiketi="Geri alındı" />
              </div>
              {y.tamamlanabilir ? (
                <button
                  type="button"
                  className="c-dugme"
                  disabled={yolda || p.devreDisi}
                  onClick={() => {
                    setIslemler((m) => ({ ...m, [y.id]: '' }));
                    p.geriAl(y).then(
                      (id) => setIslemler((m) => ({ ...m, [y.id]: id })),
                      () => setIslemler((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== y.id))),
                    );
                  }}
                >
                  Geri al
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function Yapilacaklar(p: { b: BugunPaketi; hassas: boolean; gun: string; simdi: number }): ReactElement {
  const istemci = useIstemci();
  const a = useAnlik();
  // Kilit dokunuşta senkron kurulur (null: işlem kimliği bekleniyor); yeni revizyon yeni anahtardır.
  const kilitler = kilitHaritasi(istemci);
  const [, yenidenCiz] = useState(0);
  const kilitliMi = (anahtar: string): boolean => {
    if (!kilitler.has(anahtar)) return false;
    const islemId = kilitler.get(anahtar);
    if (islemId === null || islemId === undefined) return true;
    const k = a.islemler[islemId];
    return !(k !== undefined && SERBEST.has(k.durum));
  };
  // Yaptım, Yarına ve Tamamla aynı `id:revizyon` kilidini paylaşır: peş peşe dokunuş tek işlem üretir.
  const calistir: Gonder = (y, gonder) => {
    const anahtar = kilitAnahtari(y);
    if (kilitliMi(anahtar)) return;
    kilitler.set(anahtar, null);
    yenidenCiz((n) => n + 1);
    gonder().then(
      (id) => {
        kilitler.set(anahtar, id);
        yenidenCiz((n) => n + 1);
      },
      () => {
        kilitler.delete(anahtar);
        yenidenCiz((n) => n + 1);
      },
    );
  };
  // Geri alınan görev yeniden açılır: eski Tamamla kilidi bırakılır.
  const geriAl = (y: Yapilacak): Promise<string> => {
    kilitler.delete(kilitAnahtari(y));
    return istemci.gorevGuncelle(y.id, { tamamlandi: false });
  };
  const devreDisi = p.b.kasa === 'kilitli' || a.eslesme !== 'etkin';
  const acik = p.b.yapilacaklar.filter((y) => y.tamamlandi !== true);
  const bitenler = p.b.yapilacaklar.filter((y) => y.tamamlandi === true && y.kaynak === 'google');
  const gruplar = GRUP_SIRASI.map((ad) => ({
    ad,
    ogeler: acik.filter((y) => grubu(y, p.gun) === ad).sort((x, y) => (x.vade ?? 0) - (y.vade ?? 0)),
  })).filter((g) => g.ogeler.length > 0);
  return (
    <>
      {acik.length === 0 ? <p className="t-bos">Bugün için yapılacak yok.</p> : null}
      {gruplar.map((g) => (
        <section key={g.ad}>
          <h4 className="t-meta">{g.ad}</h4>
          <ul className="c-liste">
            {g.ogeler.map((y) => {
              const islemId = kilitler.get(kilitAnahtari(y)) ?? undefined;
              const rev = y.revizyon;
              const baslik = metin(y.sinif, p.hassas, y.baslik, 'Öğe (ayrıntı gizli)');
              const meta = (
                <>
                  <span className="t-meta">
                    {vadeMetni(y, g.ad)}
                    {y.kaynak === 'yerel' ? 'Yerel' : y.kaynak === 'google' ? (y.tamamlanabilir ? 'Google' : 'Google · salt okunur — Mac’te Google’ı yeniden bağla') : 'Apple · salt okunur'}
                  </span>
                  {g.ad === 'Gecikti' ? <DurumRozeti ton="hata" etiket="Gecikti" /> : null}
                  {saatiGectiMi(y, p.b.gun, p.simdi) ? <DurumRozeti ton="uyari" etiket="Saati geçti" /> : null}
                  {islemId === undefined ? null : <IslemDurumu kayit={a.islemler[islemId]} />}
                </>
              );
              if (y.kaynak === 'google' && y.tamamlanabilir) {
                return (
                  <GoogleSatiri
                    key={y.id}
                    y={y}
                    baslik={baslik}
                    meta={meta}
                    kilitli={kilitliMi(kilitAnahtari(y))}
                    tamamla={() => calistir(y, () => istemci.gorevTamamla(y.id))}
                    devreDisi={devreDisi}
                    hassas={p.hassas}
                  />
                );
              }
              return (
                <li key={y.id} className="c-satir">
                  <div className="c-satir-govde">
                    <span className="t-kesik">{baslik}</span>
                    {meta}
                  </div>
                  {y.kaynak === 'yerel' && y.tamamlanabilir && rev !== null ? (
                    <div className="c-eylemler">
                      <button
                        type="button"
                        className="c-dugme"
                        disabled={kilitliMi(kilitAnahtari(y))}
                        onClick={() => calistir(y, () => istemci.notTamamla(y.id, rev))}
                      >
                        <Ikon ad="onay" /> Yaptım
                      </button>
                      {g.ad === 'Yaklaşan' ? null : (
                        <button
                          type="button"
                          className="c-dugme"
                          disabled={kilitliMi(kilitAnahtari(y))}
                          onClick={() => calistir(y, () => istemci.notErtele(y.id, rev))}
                        >
                          Yarına
                        </button>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <Tamamlananlar ogeler={bitenler} hassas={p.hassas} devreDisi={devreDisi} geriAl={geriAl} />
      <GorevEkleFormu devreDisi={devreDisi} />
    </>
  );
}
