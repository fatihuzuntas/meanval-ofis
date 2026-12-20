import { useEffect, useRef, useState } from 'react';
import { BakimDurumSonucuSemasi, OneriListeSonucuSemasi, OneriOnizlemeSemasi, OneriKartSonucuSemasi, type OneriGirdisi, type OneriKarti, type OneriOnizleme } from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import { DurumRozeti } from '../tasarim/Rozet.js';
import { FaturaFormu } from './onay/FaturaFormu.js';
import { FiyatKartFormu } from './onay/FiyatKartlari.js';
import { GirdiFormu } from './onay/GirdiFormu.js';
import { KartGovdesi } from './onay/KartGovdesi.js';
import { acikToplam, kartEylemleri, kartSirasi, reddedilebilir, TUR_ETIKETLERI } from './onay/onayMantik.js';
import { kartHataMetni, onizlemeHataMetni, onizlemeSatirlari } from './onay/onizlemeGosterim.js';
import './onay/onay.css';

function OnizlemeDiyalogu({ kart, onizleme, uygula, kapat, mesgul }: { kart: OneriKarti; onizleme: OneriOnizleme; uygula: () => void; kapat: () => void; mesgul: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const para = 'paraBirimi' in kart.veri ? kart.veri.paraBirimi ?? null : null;
  return <dialog ref={ref} aria-labelledby="oneri-onizleme-baslik" onClose={kapat}><h1 id="oneri-onizleme-baslik">Değişikliği onayla</h1>
    {kart.varlik !== null && <p>Müşteri: <strong>{kart.varlik}</strong></p>}
    <p>Beklenen revizyon: {onizleme.beklenenRevizyon ?? 'Yerel işlem'}</p>
    <ul>{onizlemeSatirlari(onizleme, para).map((a, i) => <li key={`${a.etiket}-${i}`} className={a.uyari ? 't-serit' : undefined} data-ton={a.uyari ? 'uyari' : undefined}>{a.etiket}: {a.onceki} → {a.yeni}</li>)}</ul>
    <button type="button" autoFocus disabled={mesgul} onClick={kapat}>Vazgeç</button> <button type="button" disabled={mesgul} onClick={uygula}>Onayla ve uygula</button></dialog>;
}
export function OnayKutusu({ aktif, onSayi, odak = null }: { aktif: boolean; onSayi: (n: number) => void; odak?: { id: number; n: number } | null }) {
  const { istemci, olaylar, kayitModu } = useOfis();
  const [secim, setSecim] = useState<{ kart: OneriKarti; onizleme: OneriOnizleme } | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const [bilgi, setBilgi] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  // Rozet yalnız sayıları ister; kart listesi (müşteri, FQDN, kanıt) yalnız sekme açıkken yüklenir.
  const sayim = useVeri(() => istemci.cagir('oneri.liste', { kapsam: 'acik', yalnizSayilar: true }, OneriListeSonucuSemasi), 'oneri-sayim', !kayitModu);
  const { veri, hata: listeHatasi, yenile } = useVeri(() => istemci.cagir('oneri.liste', { kapsam: 'acik' }, OneriListeSonucuSemasi), 'oneri-liste', aktif && !kayitModu);
  // Kaçan gün bandı ve en acil kart ikincil veri; alınamazsa liste yine çalışır.
  const bakim = useVeri(() => istemci.cagir('bakim.durum', {}, BakimDurumSonucuSemasi), 'bakim-durum-onay', aktif && !kayitModu);
  const bakimYenile = bakim.yenile;
  const sayimYenile = sayim.yenile;
  useEffect(() => { const s = sayim.veri?.acikSayilari; onSayi(kayitModu ? 0 : acikToplam(s)); }, [sayim.veri, kayitModu, onSayi]);
  useEffect(() => olaylar.dinle((o) => { if (o.type === 'oneri.guncellendi') { sayimYenile(); bakimYenile(); if (aktif) yenile(); } }));
  // Fatura kuyruğundan gelen kart kimliği: liste yüklenince o karta kaydırılır ve odaklanır.
  const odakId = odak?.id ?? null;
  const odakN = odak?.n ?? 0;
  const odakVar = veri?.kartlar.some((k) => k.id === odakId) === true;
  useEffect(() => {
    if (!aktif || odakId === null || !odakVar) return;
    const el = document.getElementById(`oneri-${odakId}`);
    el?.scrollIntoView({ block: 'center' });
    el?.focus();
  }, [aktif, odakId, odakN, odakVar]);
  async function onizle(kart: OneriKarti, girdi?: OneriGirdisi) {
    setMesgul(true); setHata(null); const s = await istemci.cagir('oneri.onizle', { oneriId: kart.id, ...(girdi === undefined ? {} : { girdi }) }, OneriOnizlemeSemasi); setMesgul(false);
    if (s === null) return; if (!s.ok) { setHata(onizlemeHataMetni(s)); return; } setSecim({ kart, onizleme: s.veri });
  }
  async function islem(kart: OneriKarti, metot: 'oneri.uygula' | 'oneri.reddet' | 'oneri.makbuzAl', onizleme?: OneriOnizleme) {
    if (metot === 'oneri.uygula' && onizleme === undefined) return;
    setMesgul(true); setHata(null); setBilgi(null);
    const params = { oneriId: kart.id, ...(onizleme?.onayId && onizleme.hash ? { onayId: onizleme.onayId, hash: onizleme.hash } : {}) };
    const s = await istemci.cagir(metot, params, OneriKartSonucuSemasi); setMesgul(false); setSecim(null);
    if (s === null) return; if (!s.ok) setHata(onizlemeHataMetni(s));
    // RPC başarılı ama kart hata durumuna düştüyse (ör. Showcase reddi) neden gösterilir.
    else if (s.veri.kart.durum === 'hata') setHata(kartHataMetni(s.veri.kart.hata ?? 'bilinmiyor'));
    // Toplu muafiyet bitince yazılan ve atlanan/reddedilen adet gösterilir (atlananlar sonraki karta düşebilir).
    const ozet = s.ok ? s.veri.kart.topluOzet : undefined;
    if (ozet !== undefined) setBilgi(`${ozet.tamam} ödeme "fatura gerekmez" işaretlendi; ${ozet.ret} ödeme atlandı ya da reddedildi.`);
    yenile(); sayimYenile();
  }
  return <div className="sekme-icerigi"><h2>Onay kutusu</h2>{kayitModu || veri?.gizli || sayim.veri?.gizli ? <p role="status">Kayıt modunda gizli</p> : !aktif ? null : <>
    {(hata ?? listeHatasi) !== null && <p role="alert">{hata ?? listeHatasi}</p>}{bilgi !== null && <p role="status">{bilgi}</p>}
    {aktif && veri?.kartlar.length === 0 && <p>Açık öneri yok.</p>}
    {bakim.veri !== null && !bakim.veri.gizli && bakim.veri.kacanGun > 0 && (
      <p className="t-serit oneri-kacan-gun" data-ton="uyari" role="status">Uygulama {bakim.veri.kacanGun} gün kapalıydı; kaçan bakım dönemleri taranıp kartlara işlendi.</p>)}
    <ul className="oneri-listesi">{kartSirasi(veri?.kartlar ?? [], bakim.veri?.enAcilOneriId).map((k) => <li className="t-kart" key={k.id} id={`oneri-${k.id}`} tabIndex={-1} aria-current={k.id === odakId ? 'true' : undefined}>
      <h3>{TUR_ETIKETLERI[k.tur]}{k.id === bakim.veri?.enAcilOneriId && <> <DurumRozeti ton="hata" etiket="En acil" kucuk /></>}</h3><p>{k.varlik ?? 'Varlık belirtilmemiş'}</p><p>{k.kanitOzeti}</p>
      <KartGovdesi kart={k} />
      {k.hata && <p role="status">{kartHataMetni(k.hata)}</p>}
      {k.bekleyenMakbuz ? <button disabled={mesgul} onClick={() => void islem(k, 'oneri.makbuzAl')}>Makbuzu al</button>
        : <>{k.veri.tur === 'ek_is_fiyati' || k.veri.tur === 'katalog_guncelleme' || k.veri.tur === 'teklif_taksidi' || k.veri.tur === 'site_fiyati' ? <FiyatKartFormu key={k.id} veri={k.veri} musteriId={k.musteriId} musteriAdi={k.varlik} mesgul={mesgul} gonder={(g) => void onizle(k, g)} /> : k.veri.tur === 'fatura_taslagi' || k.veri.tur === 'fatura_kesim' || k.veri.tur === 'fatura_toplu_muaf' ? <FaturaFormu key={`${k.id}:${JSON.stringify(k.veri)}`} veri={k.veri} mesgul={mesgul} gonder={(g) => void onizle(k, g)} /> : kartEylemleri(k).length > 0 ? <GirdiFormu key={`${k.id}:${JSON.stringify(k.veri)}`} kart={k} mesgul={mesgul} gonder={(g) => void onizle(k, g)} /> : <button disabled={mesgul} onClick={() => void onizle(k)}>Önizle</button>}
          {reddedilebilir(k) && <> <button disabled={mesgul} onClick={() => void islem(k, 'oneri.reddet')}>Reddet</button></>}</>}</li>)}</ul>
    {secim !== null && <OnizlemeDiyalogu kart={secim.kart} onizleme={secim.onizleme} mesgul={mesgul} kapat={() => setSecim(null)} uygula={() => void islem(secim.kart, 'oneri.uygula', secim.onizleme)} />}</>}</div>;
}
