import { KesifAlanYazimSonucuSemasi, KesifListeSonucuSemasi, KesifTaraSonucuSemasi, type KesifAlani } from '@ofis/contracts';
import { useEffect, useState, type FormEvent } from 'react';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { aramaAktifMi } from '../../ortak/arama.js';
import { zamanMetni } from '../../ortak/bicim.js';
import { BosDurum, Yukleniyor } from '../../tasarim/Durum.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import './kesif.css';
import { barinmaGruplari, bitisMetni, kesifAramaSuz, sicilMetni, uyariTonu } from './kesifDurumu.js';

const KAYNAK = { elle: 'Elle', proje: 'Proje', coolify: 'Coolify', showcase: 'Showcase' } as const;

function Satir({ alan, sil, mesgul }: { alan: KesifAlani; sil: (ad: string) => void; mesgul: boolean }) {
  const sicil = alan.sicil;
  const barinma = barinmaGruplari(alan);
  return <tr>
    <th scope="row"><strong className="t-kesik">{alan.alan}</strong><div className="t-cipler">{alan.kaynaklar.map((k) => <span className="t-cip" key={k}>{KAYNAK[k]}</span>)}</div>
      {alan.elle && <button type="button" className="ikincil" disabled={mesgul} aria-label={`Sil: ${alan.alan}`} onClick={() => sil(alan.alan)}>Sil</button>}</th>
    <td>{sicil.bitisGun ?? '—'}<div><DurumRozeti ton={uyariTonu(alan.uyari)} etiket={bitisMetni(sicil.kalanGun)} kucuk /></div>
      {sicil.bayat && <DurumRozeti ton="uyari" etiket="Eski veri" kucuk />}{sicilMetni(sicil) !== null && <div>{sicilMetni(sicil)}</div>}</td>
    <td>{sicil.kayitSirketi ?? '—'}</td>
    <td>{barinma.find((a) => a.fqdn === alan.alan)?.grup ?? '—'}
      {barinma.filter((a) => a.fqdn !== alan.alan).map((a) => <div key={a.fqdn} className="t-meta">{a.fqdn} · {a.grup ?? '—'}</div>)}</td>
    <td>{alan.kayitFarkiGun === null ? '—' : `${alan.kayitFarkiGun} gün`}</td>
  </tr>;
}

export function Kesif({ kurumId, arama, eslesmeDegisti }: { kurumId: string | undefined; arama: string; eslesmeDegisti: (n: number) => void }) {
  const { istemci, olaylar } = useOfis();
  const [girdi, setGirdi] = useState('');
  const [islemHatasi, setIslemHatasi] = useState<string | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const { veri, hata, yukleniyor, yenile } = useVeri(
    () => istemci.cagir('kesif.liste', kurumId === undefined ? {} : { kurumId }, KesifListeSonucuSemasi), 'kesif');
  useEffect(() => olaylar.dinle((o) => { if (o.type === 'kesif.guncellendi') yenile(); }));
  const alanlar = kesifAramaSuz(veri?.alanlar ?? [], arama);
  useEffect(() => { eslesmeDegisti(alanlar.length); }, [alanlar.length, eslesmeDegisti]);
  async function islem(metot: 'kesif.tara' | 'kesif.alanEkle' | 'kesif.alanSil', alan?: string) {
    setMesgul(true); setIslemHatasi(null);
    const params = alan === undefined ? {} : { alan };
    const sonuc = metot === 'kesif.tara'
      ? await istemci.cagir(metot, params, KesifTaraSonucuSemasi)
      : await istemci.cagir(metot, params, KesifAlanYazimSonucuSemasi);
    setMesgul(false);
    if (sonuc === null) return;
    if (!sonuc.ok) { setIslemHatasi(hataMetni(sonuc)); return; }
    if (metot === 'kesif.alanEkle') setGirdi('');
    yenile();
  }
  function ekle(e: FormEvent<HTMLFormElement>) { e.preventDefault(); void islem('kesif.alanEkle', girdi); }
  const yaklasan = veri?.alanlar.filter((a) => a.uyari === 'yaklasiyor').length ?? 0;
  const gecen = veri?.alanlar.filter((a) => a.uyari === 'gecti').length ?? 0;
  return <section className="t-kart" aria-label="Keşif">
    <div className="t-kart-ust kesif-ust"><h3 className="t-kart-baslik">Keşif</h3>
      <button type="button" disabled={mesgul || veri === null || veri.gizli || veri.taraniyor} onClick={() => void islem('kesif.tara')}>Şimdi tara</button></div>
    {veri?.taraniyor && <p role="status">Tarama sürüyor…</p>}
    {veri?.observedAt != null && <p className="t-meta">Son tarama {zamanMetni(veri.observedAt)}</p>}
    {veri !== null && <p className="t-meta">RDAP kaynak tarihi: {veri.bootstrapTarihi}</p>}
    {gecen > 0 && <p role="status">{gecen} alan adının bitişi geçti</p>}
    {yaklasan > 0 && <p role="status">{yaklasan} alan adının bitişine {veri?.uyariEsigiGun} günden az kaldı</p>}
    {veri?.kirpildi === true && <p className="t-meta">Liste çok uzun; sondaki alanların ayrıntısı gösterilmiyor</p>}
    {hata !== null && <p role="alert" className="hata">{hata}</p>}
    {islemHatasi !== null && <p role="alert" className="hata">{islemHatasi}</p>}
    {yukleniyor && veri === null && <Yukleniyor metin="Keşif yükleniyor…" satir={1} />}
    {veri?.gizli ? <p>Kayıt modunda gizli</p> : veri !== null && <>
      <form className="satir-dugmeler" onSubmit={ekle}><label htmlFor="kesif-alan">Alan adı</label>
        <input id="kesif-alan" value={girdi} onChange={(e) => setGirdi(e.target.value)} required minLength={3} maxLength={300} />
        <button type="submit" disabled={mesgul}>Ekle</button></form>
      {veri.alanlar.length === 0 ? <BosDurum metin="İzlenen alan adı yok" ikon="zincir" /> : alanlar.length === 0 && aramaAktifMi(arama) ? null :
        <div className="tablo-kaydirma" role="region" aria-label="Keşif alan adları tablosu" tabIndex={0}><table aria-label="Keşif alan adları"><thead><tr><th scope="col">Alan adı</th><th scope="col">Bitiş</th><th scope="col">Kayıt şirketi</th><th scope="col">Barınma</th><th scope="col">Kayıt farkı</th></tr></thead>
          <tbody>{alanlar.map((a) => <Satir key={a.alan} alan={a} mesgul={mesgul} sil={(ad) => void islem('kesif.alanSil', ad)} />)}</tbody></table></div>}
    </>}
  </section>;
}
