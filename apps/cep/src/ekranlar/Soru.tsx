// Soru sor: röle üzerinden araçsız soru-cevap. Mac açıksa Mac'teki Claude, değilse röle API'si (Gemini/Claude)
// yanıtlar; kaynak yanıtın altında küçük etiketle görünür. Geçmiş yalnız telefonda (şifreli).
// Her yanıtın altında "Mac'e iş ver" kartı; "ÖNERİLEN İŞ:" satırı varsa kart onunla dolar.
import { useEffect, useId, useRef, useState, type FormEvent, type ReactElement } from 'react';
import type { SoruKaynak } from '@ofis/mobil-protokol';
import {
  istanbulSaati,
  kaynakEtiketi,
  soruHataMetni,
  soruMesajlari,
  type SoruButcesi,
  type SoruKaydi,
} from '../cekirdek/soru.js';
import { useAnlik, useGezinme, useIstemci } from '../bilesenler/CepBaglami.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { EkranBasligi } from '../bilesenler/Kabuk.js';
import { Serit } from '../bilesenler/Rozet.js';

function ButceBandi(p: { butce: SoruButcesi | null; hataKodu: string | null; mac: boolean }): ReactElement | null {
  const b = p.butce;
  if (b !== null && !b.etkin) {
    return (
      <Serit ton="durgun" ikon="durdur" rol="status">
        Soru-cevap rölede kapalı.
      </Serit>
    );
  }
  // API bütçesi bitse de Mac çevrimiçiyse sorular Mac'e gider.
  if (p.hataKodu === 'soru_tavan' || (b !== null && b.kalan === 0 && !p.mac)) {
    return (
      <Serit ton="hata" ikon="saat" rol="status">
        Günlük token tavanı doldu.
        {b === null ? '' : ` Yenilenme: ${istanbulSaati(b.yenilenme)} (İstanbul).`}
      </Serit>
    );
  }
  if (p.hataKodu === 'soru_saatlik' || (b !== null && b.saatlikKalan === 0)) {
    return (
      <Serit ton="uyari" ikon="saat" rol="status">
        Saatlik soru sınırı doldu. Biraz sonra yeniden dene.
      </Serit>
    );
  }
  return null;
}

function IsKarti(p: { oneri: string | null; soru: string }): ReactElement {
  const { git } = useGezinme();
  const metin = p.oneri ?? p.soru;
  return (
    <div className="c-oneri">
      {p.oneri === null ? null : (
        <p className="c-govde">
          <strong>Önerilen iş:</strong> {p.oneri}
        </p>
      )}
      <button type="button" className="c-dugme" onClick={() => git('isver', { metin, kaynak: 'soru' })}>
        <Ikon ad="gonder" /> Mac’e iş ver
      </button>
    </div>
  );
}

export function Soru(): ReactElement {
  const { kayit, modRev } = useAnlik();
  return <Sohbet key={modRev} kayitModu={kayit.acik} />;
}

function Kaynak(p: { kaynak: SoruKaynak | null | undefined }): ReactElement | null {
  return p.kaynak === null || p.kaynak === undefined ? null : <p className="t-meta">{kaynakEtiketi(p.kaynak)}</p>;
}

function Sohbet(p: { kayitModu: boolean }): ReactElement {
  const istemci = useIstemci();
  const { mac } = useAnlik();
  const kimlik = useId();
  const [gecmis, setGecmis] = useState<SoruKaydi[]>([]);
  const [girdi, setGirdi] = useState('');
  const [akan, setAkan] = useState<string | null>(null);
  const [akanKaynak, setAkanKaynak] = useState<SoruKaynak | null>(null);
  const [butce, setButce] = useState<SoruButcesi | null>(null);
  const [sonHata, setSonHata] = useState<string | null>(null);
  const iptal = useRef<AbortController | null>(null);

  useEffect(() => {
    let canli = true;
    if (!p.kayitModu) void istemci.soruGecmisiAl().then((g) => canli && setGecmis(g));
    void istemci
      .butce()
      .then((b) => canli && setButce(b))
      .catch(() => undefined);
    return () => {
      canli = false;
      iptal.current?.abort();
    };
  }, [istemci, p.kayitModu]);

  function kaydet(liste: SoruKaydi[]): void {
    setGecmis(liste);
    if (!p.kayitModu) void istemci.soruGecmisiYaz(liste);
  }

  async function gonder(e: FormEvent): Promise<void> {
    e.preventDefault();
    const metin = girdi.trim();
    if (metin === '' || akan !== null) return;
    const yeni: SoruKaydi[] = [...(p.kayitModu ? [] : gecmis), { rol: 'kullanici', metin }];
    kaydet(yeni);
    setGirdi('');
    setAkan('');
    setAkanKaynak(null);
    setSonHata(null);
    const ac = new AbortController();
    iptal.current = ac;
    const s = await istemci.soru(soruMesajlari(yeni), (m) => setAkan(m), ac.signal, setAkanKaynak);
    if (ac.signal.aborted) return;
    iptal.current = null;
    setAkan(null);
    setSonHata(s.hataKodu);
    const yanit: SoruKaydi = { rol: 'asistan', metin: s.govde, onerilenIs: s.onerilenIs, hataKodu: s.hataKodu, kaynak: s.kaynak };
    kaydet([...yeni, yanit]);
    if (s.bitti !== null) {
      const bitti = s.bitti;
      setButce((b) => (b === null ? b : { ...b, kalan: bitti.kalan, yenilenme: bitti.yenilenme }));
    } else {
      void istemci.butce().then(setButce).catch(() => undefined);
    }
  }

  const doldu = butce !== null && (!butce.etkin || (butce.kalan === 0 && !mac.cevrimici));
  return (
    <div className="c-ekran c-soru">
      <EkranBasligi baslik="Soru sor">
        {gecmis.length === 0 ? null : (
          <button type="button" className="c-dugme" onClick={() => kaydet([])}>
            <Ikon ad="cop" /> Temizle
          </button>
        )}
      </EkranBasligi>
      <ButceBandi butce={butce} hataKodu={sonHata} mac={mac.cevrimici} />
      <ol className="c-sohbet" aria-live="polite">
        {gecmis.map((m, i) => (
          <li key={i} className="c-balon" data-rol={m.rol}>
            {m.hataKodu !== null && m.hataKodu !== undefined ? (
              <Serit ton="hata">{soruHataMetni(m.hataKodu, butce)}</Serit>
            ) : null}
            {m.metin === '' ? null : <p className="c-govde">{m.metin}</p>}
            {m.rol === 'asistan' && m.metin !== '' ? <Kaynak kaynak={m.kaynak} /> : null}
            {m.rol === 'asistan' && (m.hataKodu ?? null) === null ? (
              <IsKarti oneri={m.onerilenIs ?? null} soru={gecmis[i - 1]?.metin ?? ''} />
            ) : null}
          </li>
        ))}
        {akan === null ? null : (
          <li className="c-balon" data-rol="asistan" aria-busy="true">
            <p className="c-govde">{akan === '' ? 'Yanıt bekleniyor…' : akan}</p>
            <Kaynak kaynak={akanKaynak} />
          </li>
        )}
      </ol>
      <form className="c-form c-soru-form" onSubmit={(e) => void gonder(e)}>
        <label htmlFor={`${kimlik}-soru`} className="t-sr">
          Sorun
        </label>
        <textarea
          id={`${kimlik}-soru`}
          rows={3}
          maxLength={8000}
          value={girdi}
          placeholder="Sorunu yaz"
          onChange={(e) => setGirdi(e.target.value)}
          aria-describedby={`${kimlik}-uyari`}
        />
        <p id={`${kimlik}-uyari`} className="t-meta">
          <Ikon ad="ucgen" /> Bu metin yapay zekâ sağlayıcısına gönderilir (Mac açıksa Mac’teki Claude, değilse röle API’si). Kişisel, sağlık ya da finans bilgisi yazma.
          {butce === null || !butce.etkin ? '' : ` Kalan günlük bütçe: ${butce.kalan.toLocaleString('tr-TR')} token.`}
        </p>
        <div className="c-eylemler">
          {akan === null ? (
            <button type="submit" className="c-dugme c-dugme-ana" disabled={girdi.trim() === '' || doldu}>
              <Ikon ad="gonder" /> Gönder
            </button>
          ) : (
            <button type="button" className="c-dugme" onClick={() => iptal.current?.abort()}>
              <Ikon ad="durdur" /> Durdur
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
