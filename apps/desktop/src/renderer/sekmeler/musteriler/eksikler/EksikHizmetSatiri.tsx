// Tek hizmet satırı: yansımadaki güncel değerler ve yalnız eksik alanların girdileri. Gönderim müşteri bloğundadır.
import type { ParaBirimi } from '@ofis/contracts';
import { useId } from 'react';
import { HesapSahibiSemasi, hizmetTuruEtiketi, OdeyenSemasi, ParaBirimiSemasi, YansitmaKipiSemasi, type EksikHizmet, type HesapSahibi, type Odeyen, type YansitmaKipi } from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../../../ortak/bicim.js';
import { DurumRozeti } from '../../../tasarim/Rozet.js';
import { HESAP_SAHIBI_ETIKETLERI, ODEYEN_ETIKETLERI, YANSITMA_ETIKETLERI } from '../musteriGosterim.js';
import {
  EKSIK_ALAN_ETIKETLERI, etkinSahiplik, hepsiBende, hizmetAdi, taslakParaBirimi, hizmetDegistiMi, hizmetSorunlari, sahiplikEksikMi, tutarGirdisiGorunurMu, tutarSilinecekMi, yazilabilirEksikler,
  type HizmetTaslagi,
} from './eksikMantik.js';

interface SahiplikDegerleri { hesapSahibi: string; odeyen: string; yansitma: string }
type SahiplikYamasi = { hesapSahibi: HesapSahibi } | { odeyen: Odeyen } | { yansitma: YansitmaKipi };

/** Hesap sahibi, ödeyen ve yansıtma seçimleri; satır ve yeni hizmet formu ortak kullanır. */
export function SahiplikSecimleri({ kimlik, deger, degistir, sorunKimligi, gecersiz, pasif }: {
  kimlik: string; deger: SahiplikDegerleri; degistir: (y: SahiplikYamasi) => void; sorunKimligi?: string; gecersiz: boolean; pasif?: boolean;
}) {
  const ortak = { disabled: pasif === true, 'aria-invalid': gecersiz || undefined, 'aria-describedby': gecersiz ? sorunKimligi : undefined } as const;
  return (
    <>
      <label htmlFor={`${kimlik}-sahip`}>Hesap sahibi
        <select id={`${kimlik}-sahip`} {...ortak} value={deger.hesapSahibi} onChange={(e) => { const x = HesapSahibiSemasi.safeParse(e.target.value); if (x.success) degistir({ hesapSahibi: x.data }); }}>
          {HesapSahibiSemasi.options.map((o) => <option key={o} value={o}>{HESAP_SAHIBI_ETIKETLERI[o]}</option>)}
        </select></label>
      <label htmlFor={`${kimlik}-odeyen`}>Ödeyen
        <select id={`${kimlik}-odeyen`} {...ortak} value={deger.odeyen} onChange={(e) => { const x = OdeyenSemasi.safeParse(e.target.value); if (x.success) degistir({ odeyen: x.data }); }}>
          {OdeyenSemasi.options.map((o) => <option key={o} value={o}>{ODEYEN_ETIKETLERI[o]}</option>)}
        </select></label>
      <label htmlFor={`${kimlik}-yansitma`}>Yansıtma
        <select id={`${kimlik}-yansitma`} {...ortak} value={deger.yansitma} onChange={(e) => { const x = YansitmaKipiSemasi.safeParse(e.target.value); if (x.success) degistir({ yansitma: x.data }); }}>
          {YansitmaKipiSemasi.options.map((o) => <option key={o} value={o}>{YANSITMA_ETIKETLERI[o]}</option>)}
        </select></label>
    </>
  );
}

/** Tutar girdisi ve para birimi seçimi; satır ve yeni hizmet formu ortak kullanır. */
export function TutarAlani({ kimlik, tutar, paraBirimi, degistir, gecersiz, sorunKimligi, pasif }: {
  kimlik: string; tutar: string; paraBirimi: string; degistir: (y: { tutar?: string; paraBirimi?: ParaBirimi }) => void;
  gecersiz: boolean; sorunKimligi?: string; pasif?: boolean;
}) {
  return (
    <div className="eksik-tutar">
      <label htmlFor={`${kimlik}-tutar`}>Tutar
        <input id={`${kimlik}-tutar`} inputMode="decimal" autoComplete="off" disabled={pasif === true} value={tutar}
          aria-invalid={gecersiz || undefined} aria-describedby={gecersiz ? sorunKimligi : undefined} onChange={(e) => degistir({ tutar: e.target.value })} /></label>
      <label htmlFor={`${kimlik}-para`}>Para birimi
        <select id={`${kimlik}-para`} disabled={pasif === true} value={paraBirimi}
          onChange={(e) => { const x = ParaBirimiSemasi.safeParse(e.target.value); if (x.success) degistir({ paraBirimi: x.data }); }}>
          {ParaBirimiSemasi.options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select></label>
    </div>
  );
}

function GuncelDegerler({ h }: { h: EksikHizmet }) {
  const parcalar = [
    h.saglayici ?? 'Sağlayıcı yok',
    h.donemBaslangic === null ? `Bitiş ${tarihMetni(h.donemBitis)}` : `${tarihMetni(h.donemBaslangic)} – ${tarihMetni(h.donemBitis)}`,
    h.tutar === null ? 'Tutar yok' : paraMetni(h.tutar.kurus, h.tutar.paraBirimi),
    `${HESAP_SAHIBI_ETIKETLERI[h.hesapSahibi]} / ${ODEYEN_ETIKETLERI[h.odeyen]} / ${YANSITMA_ETIKETLERI[h.yansitma]}`,
  ];
  return <p className="t-meta eksik-guncel">{parcalar.join(' · ')}</p>;
}

export function EksikHizmetSatiri({ h, t, degistir }: { h: EksikHizmet; t: HizmetTaslagi; degistir: (y: Partial<HizmetTaslagi>) => void }) {
  const kimlik = useId();
  const eksik = yazilabilirEksikler(h);
  const yaz = h.yazilabilir;
  const sorunlar = hizmetDegistiMi(h, t) ? hizmetSorunlari(h, t) : [];
  const sorunKimligi = `${kimlik}-sorun`;
  const tutarGoster = tutarGirdisiGorunurMu(h, t);
  const tutarSorun = sorunlar.length > 0 && (tutarGoster || t.tutar.trim() !== '');
  const silinecek = tutarSilinecekMi(h, t);
  return (
    <fieldset className="eksik-hizmet" data-pasif={t.pasifeAl ? 'true' : undefined}>
      <legend>{hizmetTuruEtiketi(h.tur)} · {hizmetAdi(h)}{!h.aktif && <> <DurumRozeti ton="durgun" etiket="Pasif" kucuk /></>}</legend>
      <GuncelDegerler h={h} />
      <p className="eksik-rozetler">{eksik.map((e) => <DurumRozeti key={e} ton="uyari" etiket={e === 'pasif_acik_odeme' ? EKSIK_ALAN_ETIKETLERI[e] : `${EKSIK_ALAN_ETIKETLERI[e]} eksik`} kucuk />)}</p>
      {!yaz && <p className="t-meta">Bu satır Ofis'ten yazılamıyor (revizyon yok ya da müşteri arşivli).</p>}
      <div className="eksik-alanlar">
        {h.eksikler.includes('saglayici') && (
          <label htmlFor={`${kimlik}-saglayici`}>Sağlayıcı
            <input id={`${kimlik}-saglayici`} maxLength={200} disabled={!yaz} value={t.saglayici} onChange={(e) => degistir({ saglayici: e.target.value })} /></label>
        )}
        {h.eksikler.includes('donem_baslangic') && (
          <label htmlFor={`${kimlik}-donem`}>Dönem başlangıcı
            <input id={`${kimlik}-donem`} type="date" disabled={!yaz} value={t.donemBaslangic} onChange={(e) => degistir({ donemBaslangic: e.target.value })} /></label>
        )}
        {h.eksikler.includes('tanimlayici') && (
          <label htmlFor={`${kimlik}-tanim`}>Alan adı (tanımlayıcı)
            <input id={`${kimlik}-tanim`} maxLength={253} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="ornek.com" disabled={!yaz}
              value={t.tanimlayici} aria-invalid={sorunlar.length > 0 && t.tanimlayici.trim() !== '' || undefined} aria-describedby={sorunlar.length > 0 ? sorunKimligi : undefined}
              onChange={(e) => degistir({ tanimlayici: e.target.value.toLowerCase() })} /></label>
        )}
        {tutarGoster && (
          <TutarAlani kimlik={kimlik} tutar={t.tutar} paraBirimi={taslakParaBirimi(h, t)} degistir={degistir} gecersiz={tutarSorun} sorunKimligi={sorunKimligi} pasif={!yaz} />
        )}
        {sahiplikEksikMi(h) && (
          <SahiplikSecimleri kimlik={kimlik} deger={etkinSahiplik(h, t)} degistir={degistir} sorunKimligi={sorunKimligi} gecersiz={sorunlar.length > 0} pasif={!yaz} />
        )}
      </div>
      <div className="eksik-eylemler">
        {sahiplikEksikMi(h) && (
          <button type="button" className="ikincil kucuk" disabled={!yaz} onClick={() => degistir(hepsiBende(t))}>Hepsi bende</button>
        )}
        {h.aktif && (
          <label className="satir-etiketi">
            <input type="checkbox" disabled={!yaz} checked={t.pasifeAl} aria-describedby={h.acikOdemeAdedi > 0 ? `${kimlik}-pasif` : undefined} onChange={(e) => degistir({ pasifeAl: e.target.checked })} />
            Pasife al
          </label>
        )}
      </div>
      {t.pasifeAl && h.acikOdemeAdedi > 0 && (
        <p id={`${kimlik}-pasif`} className="t-meta">Bu hizmetin {h.acikOdemeAdedi} açık ödemesi var; ödemeler kalır; aşağıdaki "Açık ödemeler" listesinden silme kartı aç.</p>
      )}
      {silinecek && <p className="t-meta" role="status">Tutar silinecek: yansıtılmayan kalemde tutar olamaz ({paraMetni(h.tutar?.kurus ?? null, h.paraBirimi)}).</p>}
      <ul id={sorunKimligi} className="eksik-sorunlar" aria-live="polite">{sorunlar.map((s) => <li key={s}>{s}</li>)}</ul>
    </fieldset>
  );
}
