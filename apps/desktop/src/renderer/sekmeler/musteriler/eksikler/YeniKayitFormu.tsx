// Yeni hizmet alanları (mevcut müşteri bloğunda ve yeni müşteri formunda ortak) ve "Yeni müşteri + hizmet" formu.
import { useId, useState } from 'react';
import { YeniHizmetTuruSemasi, type MusteriEksikKartAcParams } from '@ofis/contracts';
import {
  BOS_YENI_HIZMET, BOS_YENI_MUSTERI, hepsiBende, ILISKI_SECENEKLERI, slugla, YENI_HIZMET_TURLERI, yeniHizmetSorunlari, yeniMusteriParametreleri,
  type YeniHizmetTaslagi, type YeniMusteriTaslagi,
} from './eksikMantik.js';
import { SahiplikSecimleri, TutarAlani } from './EksikHizmetSatiri.js';

/** Tek yeni hizmet: tür, etiket, tanımlayıcı (alan adı için zorunlu), dönem, tutar ve sahiplik. */
export function YeniHizmetFormu({ no, t, degistir, kaldir }: { no: number; t: YeniHizmetTaslagi; degistir: (y: Partial<YeniHizmetTaslagi>) => void; kaldir: () => void }) {
  const kimlik = useId();
  const sorunlar = yeniHizmetSorunlari(t);
  const sorunKimligi = `${kimlik}-sorun`;
  const alanAdi = t.tur === 'alan_adi';
  return (
    <fieldset className="eksik-hizmet eksik-yeni">
      <legend>Yeni hizmet {no}</legend>
      <div className="eksik-alanlar">
        <label htmlFor={`${kimlik}-tur`}>Tür
          <select id={`${kimlik}-tur`} value={t.tur} onChange={(e) => { const x = YeniHizmetTuruSemasi.safeParse(e.target.value); if (x.success) degistir({ tur: x.data }); }}>
            {YENI_HIZMET_TURLERI.map((o) => <option key={o.deger} value={o.deger}>{o.etiket}</option>)}
          </select></label>
        <label htmlFor={`${kimlik}-tanim`}>{alanAdi ? 'Alan adı (zorunlu)' : 'Tanımlayıcı'}
          <input id={`${kimlik}-tanim`} maxLength={253} required={alanAdi} autoComplete="off" autoCapitalize="none" spellCheck={false} value={t.tanimlayici}
            placeholder={alanAdi ? 'ornek.com' : ''} onChange={(e) => degistir({ tanimlayici: e.target.value.toLowerCase() })} /></label>
        <label htmlFor={`${kimlik}-etiket`}>Etiket
          <input id={`${kimlik}-etiket`} maxLength={300} value={t.etiket} onChange={(e) => degistir({ etiket: e.target.value })} /></label>
        <label htmlFor={`${kimlik}-saglayici`}>Sağlayıcı
          <input id={`${kimlik}-saglayici`} maxLength={200} value={t.saglayici} onChange={(e) => degistir({ saglayici: e.target.value })} /></label>
        <label htmlFor={`${kimlik}-bas`}>Dönem başlangıcı
          <input id={`${kimlik}-bas`} type="date" value={t.donemBaslangic} onChange={(e) => degistir({ donemBaslangic: e.target.value })} /></label>
        <label htmlFor={`${kimlik}-bit`}>Dönem bitişi (zorunlu)
          <input id={`${kimlik}-bit`} type="date" required value={t.donemBitis} onChange={(e) => degistir({ donemBitis: e.target.value })} /></label>
        <label htmlFor={`${kimlik}-yil`}>Dönem (yıl)
          <input id={`${kimlik}-yil`} type="number" min={1} max={100} inputMode="numeric" value={t.donemYil} onChange={(e) => degistir({ donemYil: e.target.value })} /></label>
        <TutarAlani kimlik={kimlik} tutar={t.tutar} paraBirimi={t.paraBirimi} degistir={degistir} gecersiz={sorunlar.length > 0} sorunKimligi={sorunKimligi} />
        <SahiplikSecimleri kimlik={kimlik} deger={t} degistir={degistir} sorunKimligi={sorunKimligi} gecersiz={sorunlar.length > 0} />
      </div>
      <div className="eksik-eylemler">
        <button type="button" className="ikincil kucuk" onClick={() => degistir(hepsiBende(t))}>Hepsi bende</button>
        <button type="button" className="ikincil kucuk" onClick={kaldir}>Hizmeti kaldır</button>
      </div>
      <ul id={sorunKimligi} className="eksik-sorunlar" aria-live="polite">{sorunlar.map((s) => <li key={s}>{s}</li>)}</ul>
    </fieldset>
  );
}

/** "Yeni hizmet ekle" düğmesi ve eklenmiş yeni hizmet formları. */
export function YeniHizmetListesi({ liste, degisti }: { liste: readonly YeniHizmetTaslagi[]; degisti: (yeni: readonly YeniHizmetTaslagi[]) => void }) {
  return (
    <>
      {liste.map((t, i) => (
        <YeniHizmetFormu key={i} no={i + 1} t={t} kaldir={() => degisti(liste.filter((_, n) => n !== i))}
          degistir={(y) => degisti(liste.map((x, n) => (n === i ? { ...x, ...y } : x)))} />
      ))}
      <button type="button" className="ikincil kucuk" onClick={() => degisti([...liste, BOS_YENI_HIZMET])}>Yeni hizmet ekle</button>
    </>
  );
}

/** Yeni müşteri + en az bir hizmet; tek onay kartı açar. */
export function YeniMusteriFormu({ mesgul, hata, gonder }: { mesgul: boolean; hata: string | null; gonder: (p: MusteriEksikKartAcParams) => Promise<boolean> }) {
  const kimlik = useId();
  const [t, setT] = useState<YeniMusteriTaslagi>(BOS_YENI_MUSTERI);
  const sonuc = yeniMusteriParametreleri(t);
  const ata = (y: Partial<YeniMusteriTaslagi>) => setT((o) => ({ ...o, ...y }));
  async function yolla(e: React.FormEvent) {
    e.preventDefault();
    if (!sonuc.ok) return;
    if (await gonder(sonuc.params)) setT(BOS_YENI_MUSTERI);
  }
  return (
    <form className="eksik-yeni-musteri" onSubmit={(e) => void yolla(e)} noValidate aria-labelledby={`${kimlik}-baslik`}>
      <h3 id={`${kimlik}-baslik`}>Yeni müşteri + hizmet</h3>
      <div className="eksik-alanlar">
        <label htmlFor={`${kimlik}-ad`}>Müşteri adı
          <input id={`${kimlik}-ad`} maxLength={300} required value={t.ad}
            onChange={(e) => ata({ ad: e.target.value, ...(t.slugElle ? {} : { slug: slugla(e.target.value) }) })} /></label>
        <label htmlFor={`${kimlik}-sirket`}>Şirket (isteğe bağlı)
          <input id={`${kimlik}-sirket`} maxLength={300} value={t.sirket} onChange={(e) => ata({ sirket: e.target.value })} /></label>
        <label htmlFor={`${kimlik}-slug`}>Kısa ad (slug)
          <input id={`${kimlik}-slug`} maxLength={100} required autoComplete="off" autoCapitalize="none" spellCheck={false} value={t.slug}
            onChange={(e) => ata({ slug: e.target.value.toLowerCase(), slugElle: true })} /></label>
        <label htmlFor={`${kimlik}-iliski`}>İlişki
          <select id={`${kimlik}-iliski`} value={t.iliski}
            onChange={(e) => { const x = ILISKI_SECENEKLERI.find((o) => o.deger === e.target.value); if (x !== undefined) ata({ iliski: x.deger }); }}>
            {ILISKI_SECENEKLERI.map((o) => <option key={o.deger} value={o.deger}>{o.etiket}</option>)}
          </select></label>
      </div>
      <YeniHizmetListesi liste={t.hizmetler} degisti={(hizmetler) => ata({ hizmetler })} />
      {!sonuc.ok && !sonuc.bos && <p className="eksik-sorunlar" role="status">{sonuc.hata}</p>}
      {hata !== null && <p className="eksik-sorunlar" role="alert">{hata}</p>}
      <div className="eksik-eylemler">
        <button type="submit" disabled={mesgul || !sonuc.ok}>Yeni müşteri için onay kartı aç</button>
      </div>
    </form>
  );
}
