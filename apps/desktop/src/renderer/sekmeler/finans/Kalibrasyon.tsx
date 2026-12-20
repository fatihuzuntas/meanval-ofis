import { useEffect, useRef, useState } from 'react';
import { FIYAT_KALEMLERI, KalemKoduSemasi, KarmasiklikSemasi, FiyatKalibrasyonAlSonucuSemasi, FiyatKalibrasyonKaydetSonucuSemasi, FiyatKatalogOneriSonucuSemasi, FiyatKatalogOnaylaSonucuSemasi, REFERANS_SENARYOLAR, type FiyatKatalogOneriSonucu, type SenaryoKodu } from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { paraMetni } from '../../ortak/bicim.js';
import { formuDoldur, girdiKur, yuzdeMetni, type BakimKapsami, type KalibrasyonFormu } from './kalibrasyonFormu.js';

export function Kalibrasyon({ tamam }: { tamam: () => void }) {
  const { istemci, kayitModu } = useOfis();
  const [f, setF] = useState<KalibrasyonFormu | null>(null); const [taslaktan, setTaslaktan] = useState(false);
  const [cevaplar, setCevaplar] = useState<Partial<Record<SenaryoKodu, string>>>({});
  const [kapsam, setKapsam] = useState<BakimKapsami>([]);
  const [carpanlar, setCarpanlar] = useState<{ yil: string; bp: string }[]>([]);
  const [eksikler, setEksikler] = useState<string[]>([]); const [hata, setHata] = useState('');
  const [oneri, setOneri] = useState<FiyatKatalogOneriSonucu | null>(null); const [mesgul, setMesgul] = useState(false);
  // Alan değişince önceki öneri ve onay düğmesi düşer; süren öneri isteği başladığı sürümle eşleşmezse yazılmaz.
  const surum = useRef(0);
  useEffect(() => { surum.current += 1; setOneri(null); }, [f, cevaplar, kapsam, carpanlar]);
  const taslak = useVeri(() => istemci.cagir('fiyat.kalibrasyonAl', {}, FiyatKalibrasyonAlSonucuSemasi), 'fiyat-kalibrasyon', !kayitModu);
  // Kayıtlı taslakta olmayan alanlar host ön doldurmasından (ya da nötr taslaktan) dolar; ön doldurma yazım yapmaz.
  useEffect(() => {
    if (!taslak.veri) return;
    const d = formuDoldur(taslak.veri.girdi, taslak.veri.onDolgu);
    setF(d.form); setTaslaktan(d.taslaktan); setKapsam(d.kapsam); setCarpanlar(d.carpanlar); setCevaplar(d.cevaplar);
  }, [taslak.veri]);
  async function oner() {
    if (f === null) return;
    const girdi = girdiKur({ form: f, kapsam, carpanlar, cevaplar });
    setMesgul(true); setHata(''); setOneri(null); const baslangic = surum.current;
    const kayit = await istemci.cagir('fiyat.kalibrasyonKaydet', { girdi }, FiyatKalibrasyonKaydetSonucuSemasi);
    if (kayit === null) { setMesgul(false); return; } if (!kayit.ok) { setHata(hataMetni(kayit)); setMesgul(false); return; }
    setEksikler(kayit.veri.eksikler); if (kayit.veri.eksikler.length) { setMesgul(false); return; }
    const sonuc = await istemci.cagir('fiyat.katalogOner', {}, FiyatKatalogOneriSonucuSemasi); setMesgul(false);
    if (surum.current !== baslangic) return;
    if (sonuc !== null) { if (sonuc.ok) setOneri(sonuc.veri); else setHata(hataMetni(sonuc)); }
  }
  async function onayla() {
    if (!oneri) return; setMesgul(true);
    const s = await istemci.cagir('fiyat.katalogOnayla', { surum: oneri.surum, hash: oneri.hash, onayId: oneri.onayId }, FiyatKatalogOnaylaSonucuSemasi); setMesgul(false);
    if (s !== null) { if (s.ok) tamam(); else setHata(hataMetni(s)); }
  }
  if (kayitModu) return <p role="status">Kayıt modunda gizli</p>;
  if (taslak.hata) return <p role="alert">{taslak.hata}</p>;
  if (!taslak.veri || f === null) return <p>Yükleniyor…</p>;
  const ata = (a: Partial<KalibrasyonFormu>) => setF({ ...f, ...a });
  const eksik = (anahtar: string) => eksikler.includes(anahtar) && ' · Eksik';
  const alan = (ad: string, deger: string, degistir: (s: string) => void, anahtar = '') => <label>{ad}{eksik(anahtar)} <input inputMode="decimal" value={deger} onChange={(e) => degistir(e.target.value)} /></label>;
  const k = oneri?.katalog;
  return <section><h3>Kalibrasyon</h3>{hata && <p role="alert">{hata}</p>}{eksikler.length > 0 && <p role="alert">İşaretli alanları tamamla.</p>}
    {taslaktan && <p className="t-serit" data-ton="uyari" role="note">Ön doldurulmuş taslak; onaylamadan katalog oluşmaz.</p>}
    <p>Tutarlar KDV hariç.</p>
    <label>Para birimi{eksik('paraBirimi')} <select value={f.para} onChange={(e) => ata({ para: e.target.value })}><option value="">Seç</option><option>TRY</option><option>USD</option><option>EUR</option></select></label>
    {alan('Baz yıl', f.yil, (v) => ata({ yil: v }), 'bazYil')}{alan('Saatlik ücret', f.saat, (v) => ata({ saat: v }), 'saatlikKurus')}{alan('Asgari ek iş bedeli (isteğe bağlı)', f.asgari, (v) => ata({ asgari: v }), 'asgariEkIsKurus')}{alan('Yuvarlama basamağı', f.basamak, (v) => ata({ basamak: v }), 'yuvarlamaKurus')}
    <label>Yuvarlama yönü{eksik('yuvarlamaYonu')} <select value={f.yon} onChange={(e) => ata({ yon: e.target.value })}><option value="">Seç</option><option value="yukari">Yukarı</option><option value="en_yakin">En yakın</option></select></label>
    {alan('Aciliyet çarpanı (baz puan, isteğe bağlı)', f.aciliyet, (v) => ata({ aciliyet: v }))}
    <h4>Yeni site bantları{eksik('siteBantlari')}</h4>
    {alan('Backend yok: en az', f.bsAlt, (v) => ata({ bsAlt: v }))}{alan('Backend yok: en çok', f.bsUst, (v) => ata({ bsUst: v }))}
    {alan('Backend var: en az', f.blAlt, (v) => ata({ blAlt: v }))}{alan('Backend var: en çok', f.blUst, (v) => ata({ blUst: v }))}
    <h4>Yıllık bakım tarifesi (isteğe bağlı){eksik('bakimTarifesi')}</h4>
    <label>Tarife para birimi <select value={f.tarifePara} onChange={(e) => ata({ tarifePara: e.target.value })}><option>USD</option><option>TRY</option><option>EUR</option></select></label>
    {alan('Bakım: backend yok', f.tarifeYok, (v) => ata({ tarifeYok: v }))}{alan('Bakım: backend var', f.tarifeVar, (v) => ata({ tarifeVar: v }))}
    {alan('KDV oranı % (isteğe bağlı, faturalı işte gösterilir)', f.kdv, (v) => ata({ kdv: v }), 'kdvOraniBp')}
    <h4>Yıl çarpanları</h4>{carpanlar.map((c, i) => <div key={i}>{alan('Yıl', c.yil, (v) => setCarpanlar(carpanlar.map((x, j) => i === j ? { ...x, yil: v } : x)))}{alan('Çarpan (baz puan)', c.bp, (v) => setCarpanlar(carpanlar.map((x, j) => i === j ? { ...x, bp: v } : x)))}<button type="button" onClick={() => setCarpanlar(carpanlar.filter((_, j) => i !== j))}>Sil</button></div>)}<button type="button" onClick={() => setCarpanlar([...carpanlar, { yil: '', bp: '' }])}>Yıl ekle</button>
    <h4>Bakım kapsamı</h4><p>Boş bırakılırsa hiçbir kalem bakım kapsamında sayılmaz.</p>{kapsam.map((x, i) => <div key={i}><label>Kalem <select value={x.kalem} onChange={(e) => { const v = KalemKoduSemasi.safeParse(e.target.value); if (v.success) setKapsam(kapsam.map((y, j) => i === j ? { ...y, kalem: v.data } : y)); }}>{KalemKoduSemasi.options.map((v) => <option key={v} value={v}>{FIYAT_KALEMLERI[v].etiket}</option>)}</select></label><label>Azami karmaşıklık <select value={x.azamiKarmasiklik} onChange={(e) => { const v = KarmasiklikSemasi.safeParse(e.target.value); if (v.success) setKapsam(kapsam.map((y, j) => i === j ? { ...y, azamiKarmasiklik: v.data } : y)); }}>{KarmasiklikSemasi.options.map((v) => <option key={v}>{v}</option>)}</select></label><label>Azami adet <input type="number" min={1} max={20} value={x.azamiAdet} onChange={(e) => setKapsam(kapsam.map((y, j) => i === j ? { ...y, azamiAdet: Number(e.target.value) } : y))} /></label><button type="button" onClick={() => setKapsam(kapsam.filter((_, j) => i !== j))}>Sil</button></div>)}<button type="button" disabled={kapsam.length >= 30} onClick={() => setKapsam([...kapsam, { kalem: 'yeni_sayfa', azamiKarmasiklik: 'basit', azamiAdet: 1 }])}>Bakım kalemi ekle</button>
    <h4>Referans senaryolar (isteğe bağlı)</h4><p>Cevapladığın senaryolar katalog hücrelerini doldurur; boş kalırsa ek iş efor × saatlik ücretle fiyatlanır.</p>{REFERANS_SENARYOLAR.map((r) => <div key={r.kod}>{alan(`${r.kod} · ${r.metin}`, cevaplar[r.kod] ?? '', (v) => setCevaplar({ ...cevaplar, [r.kod]: v }))}</div>)}
    <button type="button" disabled={mesgul} onClick={() => void oner()}>Öneriyi göster</button>
    {oneri && k && <div className="t-kart"><h4>Öneri · sürüm {oneri.surum}</h4>
      <p>Saatlik {paraMetni(k.saatlikKurus, k.paraBirimi)} · Örnek: 20 saatlik iş {paraMetni(k.saatlikKurus * 20, k.paraBirimi)}</p>
      <p>Yeni site: backend yok {paraMetni(k.siteBantlari.backendsiz.altKurus, k.paraBirimi)} – {paraMetni(k.siteBantlari.backendsiz.ustKurus, k.paraBirimi)} · backend var {paraMetni(k.siteBantlari.backendli.altKurus, k.paraBirimi)} – {paraMetni(k.siteBantlari.backendli.ustKurus, k.paraBirimi)}</p>
      <p>Bakım: {k.bakimTarifesi === null ? 'tarife yok' : `backend yok ${paraMetni(k.bakimTarifesi.backendsizKurus, k.bakimTarifesi.paraBirimi)} · backend var ${paraMetni(k.bakimTarifesi.backendliKurus, k.bakimTarifesi.paraBirimi)}`} · KDV: {k.kdvOraniBp === null ? 'gösterilmez' : `%${yuzdeMetni(k.kdvOraniBp)}`}</p>
      {oneri.senaryoKontrol.length > 0 && <ul>{oneri.senaryoKontrol.map((s) => <li key={s.kod}>{s.kod}: {s.cevapKurus === null ? '—' : paraMetni(s.cevapKurus, k.paraBirimi)} → {s.hesapKurus === null ? '—' : paraMetni(s.hesapKurus, k.paraBirimi)}</li>)}</ul>}
      <button type="button" disabled={mesgul} onClick={() => void onayla()}>Onayla</button></div>}
  </section>;
}
