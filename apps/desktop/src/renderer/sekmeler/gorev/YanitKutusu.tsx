// Bitmiş göreve yanıt (`gorev.yanitla`): ajan soru sorup bittiyse kullanıcının mesajı aynı konuşmayı (oturumu) sürdürür.
// Ajan seçenekli soru sorduysa (Claude AskUserQuestion → `done.soru`) seçenekler düğme olur; metin alanı not/diğer.
import { useId, useState } from 'react';
import {
  gecerliSecimler, GOREV_HATA_KODLARI, GOREV_YANIT_SINIRI, KosuBaslatmaSonucuSemasi, secimMetni, type GorevSorusu,
} from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { YineDeCalistirKutusu, yineGerekliMi, type YineBekleyen } from '../../ortak/YineDeCalistir.js';
import { KomutMenusu } from './KomutMenusu.js';
import { BOS_MODEL_EFFORT, ModelEffortSecimi, modelEffortGecerliMi, modelEffortParams, type ModelEffortDegeri } from './ModelEffortSecimi.js';
import { yanitlanabilirMi, type GorevKaydi } from './gorevDurumu.js';

function SoruSecimi({ soru, secimler, sec }: { soru: GorevSorusu; secimler: readonly string[][]; sec: (i: number, etiket: string) => void }) {
  return (
    <div className="soru-secimi">
      {soru.sorular.map((q, i) => (
        <fieldset key={`${i}-${q.soru}`}>
          <legend>{q.baslik === undefined ? q.soru : <><strong>{q.baslik}</strong> · {q.soru}</>}{q.coklu ? ' (birden çok seçilebilir)' : ''}</legend>
          <div className="secenekler">
            {q.secenekler.map((s, j) => (
              <button
                key={`${j}-${s.etiket}`} type="button" className="secenek" aria-pressed={secimler[i]?.includes(s.etiket) ?? false}
                onClick={() => sec(i, s.etiket)}
              >
                <span>{s.etiket}</span>
                {s.aciklama === undefined ? null : <span className="ipucu">{s.aciklama}</span>}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

export function YanitKutusu({ g }: { g: GorevKaydi }) {
  const { istemci, kayitModu } = useOfis();
  const kimlik = useId();
  const [metin, setMetin] = useState('');
  const [secimler, setSecimler] = useState<string[][]>([]);
  const [secimMe, setSecimMe] = useState<ModelEffortDegeri>(BOS_MODEL_EFFORT);
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [yine, setYine] = useState<{ bekleyen: YineBekleyen; mesaj: string } | null>(null);
  if (!yanitlanabilirMi(g)) return null;
  const soru = g.raporlar.find((r) => r.runId === g.sonRunId)?.soru;
  // Yanıt son koşuya gider: menü o koşunun sabit sağlayıcısına göre; host'un kabul etmeyeceği durumda (hata/iptal,
  // bekleyen soru, kayıt modu, sağlayıcı bilinmiyor) gösterilmez. Ara adım denetimi host'ta.
  const komutMenusu = !kayitModu && g.sonSaglayici === 'claude' && g.durum === 'bitti' && soru === undefined;
  const komut = metin.trimStart().startsWith('/');
  const gecerli = soru === undefined ? [] : gecerliSecimler(soru, secimler);
  // En az bir seçim yeter; seçilmeyen soru metinde "(seçilmedi)" olur, not da eklenir.
  const secimVar = gecerli.some((l) => l.length > 0);

  function sec(i: number, etiket: string) {
    if (soru === undefined) return;
    setSecimler((eski) => {
      const yeni = soru.sorular.map((_, j) => [...(eski[j] ?? [])]);
      const liste = yeni[i] ?? [];
      const var_ = liste.includes(etiket);
      yeni[i] = soru.sorular[i]?.coklu === true ? (var_ ? liste.filter((x) => x !== etiket) : [...liste, etiket]) : (var_ ? [] : [etiket]);
      return yeni;
    });
  }

  async function gonder(mesaj: string, yineDeCalistir: boolean) {
    if (mesaj.trim() === '') return;
    if (!modelEffortGecerliMi(secimMe) && !mesaj.trim().startsWith('/')) {
      setHata('Model adı geçersiz.');
      return;
    }
    if (mesaj.trim().length > GOREV_YANIT_SINIRI) {
      setHata(`Yanıt en çok ${GOREV_YANIT_SINIRI} karakter olabilir; notu kısalt.`);
      return;
    }
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('gorev.yanitla', { gorevId: g.gorevId, mesaj: mesaj.trim(), ...(mesaj.trim().startsWith('/') ? {} : modelEffortParams(secimMe)), ...(yineDeCalistir ? { yineDeCalistir: true } : {}) },
      KosuBaslatmaSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (s.ok) {
      setYine(null);
      setMetin('');
      setSecimler([]);
      setSecimMe(BOS_MODEL_EFFORT);
    } else if (yineGerekliMi(s.kod)) {
      setYine({ bekleyen: { kod: s.kod, mesaj: s.mesaj }, mesaj });
    } else {
      setHata(s.kod === GOREV_HATA_KODLARI.devamEdilemez ? s.mesaj : hataMetni(s));
    }
  }

  return (
    <form className="yanit-kutusu" onSubmit={(e) => { e.preventDefault(); void gonder(soru !== undefined && secimVar ? secimMetni(soru, gecerli, metin) : metin, false); }}>
      {soru === undefined ? null : <SoruSecimi soru={soru} secimler={gecerli} sec={sec} />}
      <label htmlFor={`${kimlik}-yanit`}>{soru === undefined ? 'Yanıt yaz (aynı konuşma sürer)' : 'Not ya da başka bir cevap (isteğe bağlı)'}</label>
      <textarea
        id={`${kimlik}-yanit`} rows={3} maxLength={GOREV_YANIT_SINIRI} value={metin} disabled={mesgul}
        placeholder={soru === undefined ? 'Örn. 1. seçenekle devam et' : 'Seçeneklerde olmayan bir şey istiyorsan yaz'}
        onChange={(e) => setMetin(e.target.value)}
      />
      {!kayitModu && <ModelEffortSecimi calisanId={g.calisanId} deger={secimMe} onDegis={setSecimMe} pasif={mesgul || komut} />}
      {komutMenusu && <KomutMenusu pasif={mesgul} sec={setMetin} />}
      {yine !== null && (
        <YineDeCalistirKutusu bekleyen={yine.bekleyen} mesgul={mesgul} onOnay={() => void gonder(yine.mesaj, true)} onVazgec={() => setYine(null)} />
      )}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      <div className="satir-dugmeler">
        {soru === undefined ? (
          <button type="submit" disabled={mesgul || metin.trim() === ''}>Gönder, devam etsin</button>
        ) : (
          <>
            <button type="submit" disabled={mesgul || !secimVar}>Seçimi gönder</button>
            <button type="button" className="ikincil" disabled={mesgul || metin.trim() === ''} onClick={() => void gonder(metin, false)}>
              Yalnız yazdığımı gönder
            </button>
          </>
        )}
      </div>
    </form>
  );
}
