// Form yolu: modelsiz (0 token) alan girişi. Her soru için alan türüne uygun giriş + "Sonra" / "Uygulanmaz".
import { useId, useState, type FormEvent } from 'react';
import type { IntakeAlanAdi, IntakeSoru } from '@ofis/contracts';
import { ALAN_ETIKETLERI } from './intakeYardimci.js';
import { alanTuru, degerCoz, GECERLILIK_IPUCU, ODEME_PLANI_IPUCU } from './formCoz.js';
import { girdiBosMu, type AlanGirdisi, type AltAlanlar, type HizmetSatiri } from './formKarma.js';
import { AltAlanGirisi, CoolifyGirisi, DOMAIN_ALT_ALANLARI, HizmetGirisi, PROJE_ALT_ALANLARI } from './FormKarmaGirisleri.js';

export interface FormYaniti {
  alanlar: Record<string, unknown>;
  isaretler: Record<string, 'sonra' | 'uygulanmaz'>;
}

interface Props {
  sorular: readonly IntakeSoru[];
  mesgul: boolean;
  /** Kayıt modu: kurum adı ne metinde ne seçenek değerinde (DOM) görünür (F5). */
  kayitModu: boolean;
  /** Taslaktaki fiyatın para birimi: fiyat ve taksit seçicileri bununla başlar. */
  fiyatParaBirimi?: string | undefined;
  /** Düzeltme sorusunda mevcut değer (ör. hizmet satırları) formu doldurur. */
  baslangic?: Readonly<Record<string, AlanGirdisi>>;
  onGonder(yanit: FormYaniti): void;
}

type Isaret = 'sonra' | 'uygulanmaz';

interface GirisProps {
  alan: string;
  girdi: AlanGirdisi | undefined;
  degistir(v: AlanGirdisi): void;
  kimlik: string;
  kayitModu: boolean;
}

const ALT_ALAN_YOK: AltAlanlar = {};
const PARA_BIRIMLERI = ['TRY', 'USD', 'EUR'] as const;

function ParaBirimiSecici({ etiket, deger, degistir }: { etiket: string; deger: string; degistir(v: string): void }) {
  // Taslak başka bir ISO kodu taşıyorsa seçenekte de görünür (değer sessizce TRY'ye dönmez).
  const secenekler = [...new Set<string>([...PARA_BIRIMLERI, deger])];
  return (
    <select aria-label={etiket} value={deger} onChange={(e) => degistir(e.target.value)}>
      {secenekler.map((p) => <option key={p} value={p}>{p}</option>)}
    </select>
  );
}

const LISTE_IPUCU: Readonly<Record<string, string>> = {
  ornekler: 'Her satıra bir web adresi (ör. ornek.com)',
  musteridenBeklenenler: 'Her satıra bir madde (ör. Logo dosyası)',
};

function Giris({ alan, girdi, degistir, kimlik, kayitModu }: GirisProps) {
  const deger = typeof girdi === 'string' ? girdi : '';
  const alt = typeof girdi === 'object' && !Array.isArray(girdi) ? girdi as AltAlanlar : ALT_ALAN_YOK;
  switch (alanTuru(alan)) {
    case 'hizmetler':
      return <HizmetGirisi kimlik={kimlik} satirlar={Array.isArray(girdi) ? girdi as readonly HizmetSatiri[] : []} degistir={degistir} />;
    case 'domain':
      return <AltAlanGirisi kimlik={kimlik} alanlar={DOMAIN_ALT_ALANLARI} deger={alt} degistir={degistir} />;
    case 'proje':
      return <AltAlanGirisi kimlik={kimlik} alanlar={PROJE_ALT_ALANLARI} deger={alt} degistir={degistir} durumSecimi />;
    case 'coolify':
      return <CoolifyGirisi kimlik={kimlik} deger={alt} degistir={degistir} />;
    case 'uzunMetin':
    case 'liste':
    case 'beklenenler':
    case 'odemePlani':
      return (
        <>
          <textarea id={kimlik} rows={alanTuru(alan) === 'uzunMetin' ? 3 : 4} value={deger} onChange={(e) => degistir(e.target.value)} aria-describedby={`${kimlik}-ip`} />
          <small id={`${kimlik}-ip`} className="ipucu">
            {alanTuru(alan) === 'odemePlani' ? ODEME_PLANI_IPUCU : alanTuru(alan) === 'uzunMetin' ? '' : LISTE_IPUCU[alan] ?? 'Her satıra bir madde'}
          </small>
        </>
      );
    case 'tarih':
      return <input id={kimlik} type="date" value={deger} onChange={(e) => degistir(e.target.value)} />;
    case 'evetHayir':
      return (
        <select id={kimlik} value={deger} onChange={(e) => degistir(e.target.value)}>
          <option value="">Seçin</option>
          <option value="evet">Evet</option>
          <option value="hayir">Hayır</option>
        </select>
      );
    case 'kurum':
      // Seçenek değeri nötr; formCoz kurum alanını her zaman varsayılan kuruma çözer.
      return (
        <select id={kimlik} value={deger} onChange={(e) => degistir(e.target.value)}>
          <option value="">Seçin</option>
          <option value="varsayilan">
            {kayitModu ? 'Varsayılan kurum (yeni projeler her zaman buraya yazılır)' : "Meanval (yeni projeler her zaman Meanval'e yazılır)"}
          </option>
        </select>
      );
    case 'fiyat':
      return <input id={kimlik} inputMode="decimal" value={deger} onChange={(e) => degistir(e.target.value)} placeholder="ör. 15.000,00" />;
    case 'gecerlilik':
      return (
        <>
          <input id={kimlik} value={deger} onChange={(e) => degistir(e.target.value)} placeholder="ör. 30" aria-describedby={`${kimlik}-ip`} />
          <small id={`${kimlik}-ip`} className="ipucu">{GECERLILIK_IPUCU}</small>
        </>
      );
    case 'metin':
      return <input id={kimlik} type={alan === 'email' ? 'email' : 'text'} value={deger} onChange={(e) => degistir(e.target.value)} />;
    case 'yok':
      return <small className="ipucu">Bu alan için form girişi yok.</small>;
  }
}

export function FormAlanlari({ sorular, mesgul, kayitModu, fiyatParaBirimi, baslangic, onGonder }: Props) {
  const onek = useId();
  // Ön dolu değerler açılışta sabitlenir: üst bileşen her çizimde yeni nesne verse de karşılaştırma kimlikle yapılır.
  const [ilk] = useState<Readonly<Record<string, AlanGirdisi>>>(() => ({ ...baslangic }));
  const [degerler, setDegerler] = useState<Record<string, AlanGirdisi>>(() => ({ ...ilk }));
  const [paraBirimleri, setParaBirimleri] = useState<Record<string, string>>({});
  const [isaretler, setIsaretler] = useState<Record<string, Isaret>>({});
  const [hata, setHata] = useState<string | null>(null);
  // Taksit, ayrı seçilmedikçe aynı formdaki fiyatın ya da taslaktaki fiyatın para birimini izler.
  const birim = (alan: string) =>
    paraBirimleri[alan] ?? (alan === 'odemePlani' ? paraBirimleri['fiyat'] : undefined) ?? fiyatParaBirimi ?? 'TRY';

  function gonder(e: FormEvent) {
    e.preventDefault();
    const alanlar: Record<string, unknown> = {};
    for (const s of sorular) {
      const ham = degerler[s.alan];
      if (ham === undefined || girdiBosMu(ham) || isaretler[s.alan] !== undefined) continue;
      // Dokunulmamış ön dolu girdi (mevcut değer) gönderilmez; başka alanın gönderimini de kesmez.
      if (ilk[s.alan] !== undefined && ham === ilk[s.alan]) continue;
      const c = degerCoz(s.alan, ham, birim(s.alan));
      if (!c.ok) {
        setHata(`${ALAN_ETIKETLERI[s.alan as IntakeAlanAdi] ?? s.alan}: ${c.mesaj}`);
        return;
      }
      alanlar[s.alan] = c.deger;
    }
    const secili = Object.fromEntries(Object.entries(isaretler).filter(([ad]) => sorular.some((s) => s.alan === ad)));
    if (Object.keys(alanlar).length === 0 && Object.keys(secili).length === 0) {
      setHata('En az bir alanı doldurun ya da "Sonra" / "Uygulanmaz" seçin');
      return;
    }
    setHata(null);
    onGonder({ alanlar, isaretler: secili });
    setDegerler({});
    setIsaretler({});
  }

  if (sorular.length === 0) return null;
  return (
    <form className="form-alanlari" onSubmit={gonder} aria-label="Eksik alanlar formu">
      {sorular.map((s) => {
        const kimlik = `${onek}-${s.alan}`;
        const etiket = ALAN_ETIKETLERI[s.alan as IntakeAlanAdi] ?? s.alan;
        const isaret = isaretler[s.alan];
        return (
          <fieldset key={s.alan}>
            <legend>{etiket}</legend>
            <label htmlFor={kimlik}>{s.soru}</label>
            {isaret === undefined && (
              <Giris
                alan={s.alan} kimlik={kimlik} kayitModu={kayitModu} girdi={degerler[s.alan]}
                degistir={(v) => setDegerler((d) => ({ ...d, [s.alan]: v }))}
              />
            )}
            {(alanTuru(s.alan) === 'fiyat' || alanTuru(s.alan) === 'odemePlani') && isaret === undefined && (
              <ParaBirimiSecici
                etiket={alanTuru(s.alan) === 'fiyat' ? 'Para birimi' : 'Taksit para birimi'} deger={birim(s.alan)}
                degistir={(v) => setParaBirimleri((d) => ({ ...d, [s.alan]: v }))}
              />
            )}
            {/* Ön dolu (düzeltme) soruda işaret mevcut satırları silerdi; host da dolu alanda reddeder. */}
            {ilk[s.alan] === undefined && <div className="satir-dugmeler">
              {(['sonra', 'uygulanmaz'] as const).map((tur) => (
                <button
                  key={tur}
                  type="button"
                  className="ikincil"
                  aria-pressed={isaret === tur}
                  onClick={() => setIsaretler((m) => {
                    const kalan = Object.fromEntries(Object.entries(m).filter(([ad]) => ad !== s.alan));
                    return isaret === tur ? kalan : { ...kalan, [s.alan]: tur };
                  })}
                >
                  {tur === 'sonra' ? 'Sonra' : 'Uygulanmaz'}
                </button>
              ))}
            </div>}
          </fieldset>
        );
      })}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      <button type="submit" disabled={mesgul}>Alanları gönder</button>
    </form>
  );
}
