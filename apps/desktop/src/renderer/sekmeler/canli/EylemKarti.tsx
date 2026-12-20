// Eylem öneri kartı (plan §7.5): "reddedildi → kart → host yürütür". Komut kartta BİREBİR gösterilir ve
// düzenlenemez; bileşik komut sarı uyarı alır; git.push ön kontrolü izin vermiyorsa Yürüt kapalıdır.
import { useState } from 'react';
import { EylemSonucuSemasi, type EylemSonucu } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { EYLEM_TUR_ETIKETLERI, type AcikEylem } from './canliDurum.js';

export function EylemKarti(
  { eylem, sonuc, onSonuc }: { eylem: AcikEylem; sonuc: EylemSonucu | null; onSonuc: (e: AcikEylem, s: EylemSonucu) => void },
) {
  const { istemci, kayitModu } = useOfis();
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const { oneri, push, bilesik } = eylem.kart;
  const pushKapali = oneri.tur === 'git.push' && push?.izin !== true;

  async function yap(metot: 'eylem.yurut' | 'eylem.reddet') {
    if (mesgul) return;
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir(metot, { eylemId: eylem.eylemId }, EylemSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (s.ok) onSonuc(eylem, s.veri);
    else setHata(hataMetni(s));
  }

  return (
    <li className="kart eylem-karti" aria-label={EYLEM_TUR_ETIKETLERI[oneri.tur]}>
      <h3><span className="rozet">{EYLEM_TUR_ETIKETLERI[oneri.tur]}</span></h3>
      {kayitModu ? <p className="ipucu">Kayıt modunda öneri içeriği gizli; yürütülemez, yalnız reddedilebilir.</p> : (
        <>
          <p>{oneri.neden}</p>
          {oneri.tur === 'komut' && <pre className="eylem-komut" aria-label="Çalışacak komut">{oneri.komut}</pre>}
          {(oneri.tur === 'git.push' || oneri.tur === 'deploy') && <p>Hedef: <code>{oneri.hedef}</code></p>}
          {bilesik && <p className="uyari-kutusu" role="alert">Bileşik komut: birden çok komut zincirleniyor (<code>;</code> <code>|</code> <code>&amp;&amp;</code> <code>$(</code>). Kartta yazanı birebir okumadan yürütme.</p>}
        </>
      )}
      {push !== undefined && !kayitModu && (
        <div className="push-denetimi">
          <p>{push.uzak}/{push.dal} · {push.commitSayisi} commit gidecek</p>
          {push.nedenler.length > 0 && <ul className="kart-hata">{push.nedenler.map((n) => <li key={n}>{n}</li>)}</ul>}
          {push.uyarilar.map((u) => <p key={u} className="uyari-kutusu">{u}</p>)}
          {push.atifli.length > 0 && (
            <div className="kart-hata" role="alert">
              AI atfı taşıyan commit var; push kapısı reddeder:
              <ul>{push.atifli.map((a) => <li key={a.sha}><code>{a.sha.slice(0, 10)}</code></li>)}</ul>
            </div>
          )}
        </div>
      )}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {sonuc !== null && (
        <div role="status" className={sonuc.durum === 'hata' ? 'kart-hata' : 'basari'}>
          {sonuc.durum === 'yurutuldu' ? 'Yürütüldü.' : sonuc.durum === 'reddedildi' ? 'Reddedildi.' : 'Yürütme hata verdi.'}
          {sonuc.cikti !== undefined && !kayitModu && <pre className="eylem-cikti">{sonuc.cikti}</pre>}
          {sonuc.panelUrl !== undefined && !kayitModu && <p>Panel adresi (tarayıcıda elle aç): <code>{sonuc.panelUrl}</code></p>}
        </div>
      )}
      {sonuc === null && (
        <div className="satir-dugmeler">
          <button
            type="button"
            disabled={mesgul || kayitModu || pushKapali}
            onClick={() => void yap('eylem.yurut')}
          >{oneri.tur === 'bilgi' ? 'Tamam' : oneri.tur === 'deploy' ? 'Panelde aç' : 'Yürüt'}</button>
          {oneri.tur !== 'bilgi' && <button type="button" className="ikincil" disabled={mesgul} onClick={() => void yap('eylem.reddet')}>Reddet</button>}
        </div>
      )}
    </li>
  );
}
