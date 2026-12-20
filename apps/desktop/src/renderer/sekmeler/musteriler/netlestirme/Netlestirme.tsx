import { useEffect, useRef, useState } from 'react';
import { MusteriListeSonucuSemasi, NetlestirmeKuyrukSonucuSemasi, NetlestirmeKartSonucuSemasi, NetlestirmeKartYazimSonucuSemasi, NetlestirmeYenileSonucuSemasi, NetlestirmeTopluEleSonucuSemasi, NetlestirmeGeriAlSonucuSemasi, NetlestirmeErteleSonucuSemasi, NetlestirmeOnizleSonucuSemasi, type NetlestirmeKarti, type NetlestirmeTaslak, type NetlestirmeKapsam, type NetlestirmeElemeNedeni } from '@ofis/contracts';
import { useOfis, useVeri } from '../../../durum/baglam.js';
import { hataMetni } from '../../../durum/istemci.js';
import { paraMetni } from '../../../ortak/bicim.js';
import { KartFormu } from './KartFormu.js';
import './netlestirme.css';

export function Netlestirme({ aktif }: { aktif: boolean }) {
  const { istemci, olaylar, kayitModu } = useOfis();
  const [kapsam, setKapsam] = useState<NetlestirmeKapsam>('acik');
  const [secilen, setSecilen] = useState<string[]>([]);
  const [kume, setKume] = useState<string | null>(null);
  const [kart, setKart] = useState<NetlestirmeKarti | null>(null);
  const [taslak, setTaslak] = useState<NetlestirmeTaslak | null>(null);
  const [kirli, setKirli] = useState(false);
  const [neden, setNeden] = useState<NetlestirmeElemeNedeni>('deneme');
  const [hata, setHata] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  // Geç gelen yanıt yalnız hâlâ seçili kartın üzerine yazılır.
  const kumeRef = useRef<string | null>(kume);
  useEffect(() => { kumeRef.current = kume; }, [kume]);
  const karardaMi = kapsam === 'acik';
  const kuyruk = useVeri(() => istemci.cagir('netlestirme.kuyruk', { kapsam }, NetlestirmeKuyrukSonucuSemasi), `netlestirme-${kapsam}`, aktif && !kayitModu);
  const musteriler = useVeri(() => istemci.cagir('musteri.liste', { kapsam: 'etkin' }, MusteriListeSonucuSemasi), 'netlestirme-musteriler', aktif && !kayitModu);
  useEffect(() => olaylar.dinle((o) => { if (o.type === 'netlestirme.guncellendi') kuyruk.yenile(); if (o.type === 'musteri.guncellendi') musteriler.yenile(); }));
  useEffect(() => { if (!kume) { setKart(null); setTaslak(null); setKirli(false); return; } if (!aktif || kayitModu) return; let iptal = false; setKart(null); setTaslak(null); setKirli(false);
    void istemci.cagir('netlestirme.kart', { kume }, NetlestirmeKartSonucuSemasi).then((s) => { if (iptal || s === null) return; if (!s.ok) { setHata(hataMetni(s)); return; } setKart(s.veri.kart); setTaslak(s.veri.kart?.taslak ?? null); }); return () => { iptal = true; };
  }, [kume, aktif, kayitModu, istemci]);
  async function toplu() { if (!secilen.length) return; setMesgul(true); setHata(null);
    const s = kapsam === 'acik' ? await istemci.cagir('netlestirme.topluEle', { kumeler: secilen, neden }, NetlestirmeTopluEleSonucuSemasi) : await istemci.cagir('netlestirme.geriAl', { kumeler: secilen }, NetlestirmeGeriAlSonucuSemasi);
    setMesgul(false); if (s === null) return; if (!s.ok) { setHata(hataMetni(s)); return; } setSecilen([]); setKume(null); kuyruk.yenile(); }
  async function yenile() { setMesgul(true); const s = await istemci.cagir('netlestirme.yenile', {}, NetlestirmeYenileSonucuSemasi); setMesgul(false); if (s && !s.ok) setHata(hataMetni(s)); kuyruk.yenile(); }
  async function ertele() { if (!kart) return; const hedef = kart.kume; setMesgul(true); const s = await istemci.cagir('netlestirme.ertele', { kume: hedef }, NetlestirmeErteleSonucuSemasi); setMesgul(false); if (s && !s.ok) setHata(hataMetni(s)); else if (s && kumeRef.current === hedef) setKume(null); kuyruk.yenile(); }
  async function geriAl() { if (!kart) return; const hedef = kart.kume; setMesgul(true); const s = await istemci.cagir('netlestirme.geriAl', { kumeler: [hedef] }, NetlestirmeGeriAlSonucuSemasi); setMesgul(false); if (s && !s.ok) setHata(hataMetni(s)); else if (s && kumeRef.current === hedef) setKume(null); kuyruk.yenile(); }
  async function islem(tur: 'kaydet' | 'onizle' | 'yaz' | 'reddet' | 'makbuz') {
    if (!kart || !taslak) return; const o = kart.onizleme; const hedef = kart.kume;
    if ((tur === 'yaz' || tur === 'reddet') && (!o || kirli)) return;
    setMesgul(true); setHata(null);
    const s = tur === 'kaydet' ? await istemci.cagir('netlestirme.taslakKaydet', { kume: kart.kume, revizyon: kart.revizyon, taslak }, NetlestirmeKartYazimSonucuSemasi)
      : tur === 'onizle' ? await istemci.cagir('netlestirme.onizle', { kume: kart.kume, revizyon: kart.revizyon }, NetlestirmeOnizleSonucuSemasi)
      : tur === 'yaz' && o ? await istemci.cagir('netlestirme.yaz', { kume: kart.kume, onayId: o.onayId, hash: o.hash, revizyon: kart.revizyon }, NetlestirmeKartYazimSonucuSemasi)
      : tur === 'reddet' && o ? await istemci.cagir('netlestirme.onayReddet', { kume: kart.kume, onayId: o.onayId }, NetlestirmeKartYazimSonucuSemasi)
      : await istemci.cagir('netlestirme.makbuzAl', { kume: kart.kume }, NetlestirmeKartYazimSonucuSemasi);
    setMesgul(false); if (s === null) return; if (kumeRef.current !== hedef) { kuyruk.yenile(); return; }
    if (!s.ok) { setHata(s.kod === 'onizleme_bayat' ? 'Önizleme bayat; taslağı yeniden gözden geçirip önizleyin.' : hataMetni(s)); const t = await istemci.cagir('netlestirme.kart', { kume: hedef }, NetlestirmeKartSonucuSemasi); if (t?.ok && t.veri.kart && !kirli && kumeRef.current === hedef) { setKart(t.veri.kart); setTaslak(t.veri.kart.taslak); } kuyruk.yenile(); return; }
    setKart(s.veri.kart); setTaslak(s.veri.kart.taslak); setKirli(false); kuyruk.yenile();
  }
  if (kayitModu || kuyruk.veri?.gizli) return <p role="status">Kayıt modunda gizli</p>;
  return <div><div className="sekme-basligi"><h2>Netleştirme</h2><button disabled={mesgul} onClick={() => void yenile()}>Adayları yenile</button></div>
    {(hata ?? kuyruk.hata ?? musteriler.hata) && <p role="alert">{hata ?? kuyruk.hata ?? musteriler.hata}</p>}
    <div className="netlestirme-sutunlar"><section><h3>Kuyruk</h3><label>Görünüm <select value={kapsam} onChange={(e) => { const x = e.target.value; if (x === 'acik' || x === 'ertelenen' || x === 'elenen') { setKapsam(x); setSecilen([]); setKume(null); } }}><option value="acik">Açık</option><option value="ertelenen">Ertelenen</option><option value="elenen">Elenen</option></select></label>
      {kapsam === 'acik' && <label>Eleme nedeni <select value={neden} onChange={(e) => { const x = e.target.value; if (x === 'deneme' || x === 'arsiv' || x === 'ic_is' || x === 'yinelenen') setNeden(x); }}><option value="deneme">Deneme</option><option value="arsiv">Arşiv</option><option value="ic_is">İç iş</option><option value="yinelenen">Yinelenen</option></select></label>}
      <button disabled={mesgul || secilen.length === 0} onClick={() => void toplu()}>{kapsam === 'acik' ? 'Seçilenleri ele' : 'Seçilenleri geri al'}</button><ul>{kuyruk.veri?.ogeler.map((o) => <li key={o.kume}><label><input type="checkbox" checked={secilen.includes(o.kume)} disabled={!secilen.includes(o.kume) && secilen.length >= 200} onChange={(e) => setSecilen(e.target.checked ? [...secilen, o.kume] : secilen.filter((x) => x !== o.kume))} /><span className="sr-only">Seç: {o.baslik}</span></label> <button aria-pressed={kume === o.kume} onClick={() => { if (!kirli || window.confirm('Kaydedilmemiş taslak değişiklikleri bırakılsın mı?')) setKume(o.kume); }}>{o.baslik}</button> {o.yeniKanit || o.yenidenAcildi ? 'Yeni kanıt' : ''}{o.bekleyenMakbuz ? ' · Makbuz bekliyor' : ''}</li>)}</ul></section>
      <section><h3>Kart</h3>{kart && taslak && <>{kart.bekleyenMakbuz ? <p>Yazım sonucu belirsiz. Makbuzu alın.</p> : <><p>Doğrulanma: %{kart.dogrulanmaYuzdesi}</p><h4>Kanıtlar</h4><ul>{kart.uyeler.map((u) => <li key={u.anahtar}>{u.kanit.etiket ?? u.anahtar} · {u.tur}{u.kanit.repo && ` · Repo: ${u.kanit.repo}`}{u.kanit.fqdnler.length > 0 && ` · Alan: ${u.kanit.fqdnler.join(', ')}`}{u.kanit.yerelYol && ` · Klasör: ${u.kanit.yerelYol}`}{u.kanit.canli && ' · Canlı'}{u.kanit.bitisGun && ` · Bitiş: ${u.kanit.bitisGun} (${u.kanit.bitisKaynagi ?? 'kaynak bilinmiyor'})`}{u.kanit.kayitSirketi && ` · Kayıt şirketi: ${u.kanit.kayitSirketi}`}</li>)}</ul>{kart.oneriler.iliski && <p>İlişki önerisi: {kart.oneriler.iliski}</p>}{kart.ilgiliOlabilir.length > 0 && <p>İlgili olabilir: {kart.ilgiliOlabilir.map((i) => i.etiket).join(', ')}</p>}<KartFormu taslak={taslak} musteriler={musteriler.veri?.musteriler ?? []} degistir={(t) => { setTaslak(t); setKirli(true); }} />{karardaMi ? <div><button disabled={mesgul || !kirli} onClick={() => void islem('kaydet')}>Taslağı kaydet</button> <button disabled={mesgul || kirli} onClick={() => void islem('onizle')}>Önizle</button> <button disabled={mesgul} onClick={() => void ertele()}>Ertele</button></div> : <div><p>Bu küme {kapsam === 'elenen' ? 'elendi' : 'ertelendi'}; yazmadan önce geri alın.</p><button disabled={mesgul} onClick={() => void geriAl()}>Geri al</button></div>}</>}{kart.hata && <p role="status">{kart.hata.kod}</p>}</>}</section>
      <section><h3>Değişiklik seti</h3>{kart?.bekleyenMakbuz ? <button disabled={mesgul} onClick={() => void islem('makbuz')}>Makbuzu al</button> : kart?.onizleme && !kirli ? <><p>Müşteri: {kart.onizleme.musteri.ad} {kart.onizleme.musteri.mod === 'mevcut' && `· Beklenen revizyon ${kart.onizleme.musteri.beklenenRevizyon}`}</p>{kart.onizleme.musteri.mod === 'mevcut' && kart.onizleme.musteri.iliskiDegisimi && <p>İlişki: {kart.onizleme.musteri.iliskiDegisimi.onceki ?? 'bilinmiyor'} → {kart.onizleme.musteri.iliskiDegisimi.yeni ?? 'bilinmiyor'}</p>}{kart.onizleme.musteri.mod === 'yeni' && <p>İlişki: {kart.onizleme.musteri.iliski} · Slug: {kart.onizleme.musteri.slug}</p>}<h4>Hizmetler</h4><ul>{kart.onizleme.hizmetler.map((h, i) => <li key={i}>{h.islem === 'create' ? `Ekle: ${h.tur} · ${h.tanimlayici ?? h.etiket ?? '—'} · ${h.bitisGun} · Hesap: ${h.hesapSahibi} · Ödeyen: ${h.odeyen} · Yansıtma: ${h.yansitma} · Tutar: ${h.tutarKurus === null ? 'Showcase\'e yazılmaz' : paraMetni(h.tutarKurus, h.paraBirimi)}` : `Değiştir: ${h.id} · Revizyon ${h.beklenenRevizyon} · ${h.degisenAlanlar.join(', ')}`}</li>)}</ul><h4>Yerel bağlar</h4><ul>{kart.onizleme.baglar.map((b) => <li key={`${b.tur}-${b.deger}`}>{b.tur}: {b.deger}</li>)}</ul>{karardaMi && <><button disabled={mesgul} onClick={() => void islem('yaz')}>Onayla ve yaz</button> <button disabled={mesgul} onClick={() => void islem('reddet')}>Önizlemeyi reddet</button></>}</> : <p>Önizleme yok.</p>}</section></div></div>;
}
