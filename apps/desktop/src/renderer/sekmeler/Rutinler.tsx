import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import {
  RutinKartiSemasi, RutinListeSonucuSemasi, RutinSonucuSemasi, RutinTetikYukuSemasi, type RutinKarti, type RutinTetikYuku,
} from '@ofis/contracts';
import { useModRev, useOfis, useOlaySurumu, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { zamanMetni } from '../ortak/bicim.js';
import { alanlar } from '../ortak/olayAlani.js';
import { BosDurum, Yukleniyor } from '../tasarim/Durum.js';
import { DurumNoktasi } from '../tasarim/Rozet.js';
import type { Ton } from '../tasarim/ton.js';
import './rutinler.css';
import { HaftalikOzet } from './HaftalikOzet.js';
import { GorunenKimlikSemasi } from './Ortamlar.js';

const SIKLIK = { gun: 'Her gün', hafta: 'Her hafta', ay: 'Her ay' };
const HAFTA_GUNLERI = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const KAPALI_NEDENI: Readonly<Record<NonNullable<RutinKarti['kapaliNedeni']>, string>> = {
  ayarda_kapali: "Kapalı: ofis.yaml'da açılmamış. Açmak için: ofis.yaml'da Rutinler > bu rutin > etkin.",
  proje_secimi: "Kapalı: rutin, proje seçimi isteyen bir çalışana bağlı. Çözüm: ofis.yaml'da rutine proje ver ya da rutini bir proje sorumlusuna veya projesiz bir çalışana bağla.",
};

/** Sıklık + gün + saat; eski host gün göndermezse yalnız sıklık. */
function siklikMetni(r: RutinKarti): string {
  if (r.her === 'gun' && r.aralikGun !== undefined) return `Her ${r.aralikGun} günde bir ${r.saat}`;
  if (r.her === 'hafta' && r.gunu !== undefined) return `Her hafta ${HAFTA_GUNLERI[r.gunu % 7] ?? ''} ${r.saat}`;
  if (r.her === 'ay' && r.gunu !== undefined) return `Her ayın ${r.gunu}. günü ${r.saat}`;
  return `${SIKLIK[r.her]} ${r.saat}`;
}
const TELAFI = { sor: 'Sor', calistir: 'Çalıştır', atla: 'Atla' };
const TETIK = { bekliyor: 'Karar bekliyor', calisti: 'Çalıştı', atlandi: 'Atlandı' };
const TETIK_NEDENI: Readonly<Record<string, string>> = {
  ofis_dur: 'Ofis durdurma eşiği aşıldı', gunluk_tavan: 'Günlük kullanım tavanı aşıldı',
  limitli: 'Hesap limitli', rutin_tavan: 'Rutin tetik tavanı dolu', hata: 'Tetikleme hatası',
  telafi: 'Telafi', kullanici: 'Kullanıcı kararı',
  proje_beklemede: 'Rutinin projesi beklemede', proje_arsivde: 'Rutinin projesi arşivde',
};
const IS_DURUMU = {
  planlaniyor: 'Planlanıyor', plan_bekliyor: 'Plan bekliyor', suruyor: 'Sürüyor', bitti: 'Bitti', hata: 'Hata', iptal: 'İptal',
};
// Son iş satırı (durum, çıktı sayısı) bu olaylarla tazelenir.
const IS_OLAYLARI: ReadonlySet<string> = new Set(['gorev.basladi', 'gorev.bitti', 'gorev.hata', 'gorev.iptal', 'artifact.created']);
const RutinGorunumuSemasi = RutinListeSonucuSemasi.extend({
  rutinler: RutinKartiSemasi.extend({
    rutinId: GorunenKimlikSemasi, calisanId: GorunenKimlikSemasi, projeId: GorunenKimlikSemasi.optional(),
  }).array(),
});

export function Rutinler({ aktif }: { aktif: boolean }) {
  const { istemci, kayitModu } = useOfis();
  const modRev = useModRev(istemci);
  return aktif ? <RutinIcerigi key={JSON.stringify([modRev, kayitModu])} /> : null;
}

function RutinIcerigi() {
  const { istemci, olaylar, kayitModu } = useOfis();
  const surum = useOlaySurumu(olaylar);
  const liste = useVeri(() => istemci.cagir('rutin.liste', {}, kayitModu ? RutinGorunumuSemasi : RutinListeSonucuSemasi), 'rutinler');
  // Liste ve haftalık özet birlikte tazelenir.
  const [ozetSurumu, setOzetSurumu] = useState(0);
  const hepsiniYenile = (): void => {
    liste.yenile();
    setOzetSurumu((n) => n + 1);
  };
  const yenile = useEffectEvent(hepsiniYenile);
  const listeyiYenile = useEffectEvent(() => liste.yenile());
  const sonTetikler = useMemo(() => {
    const sonuc = new Map<string, RutinTetikYuku>();
    for (const olay of olaylar.olaylar) {
      if (olay.type !== 'rutin.tetik') continue;
      const { rutinId, calisanId, zaman, durum, neden, gorevId } = alanlar(olay);
      const s = RutinTetikYukuSemasi.safeParse({ rutinId, calisanId, zaman, durum, neden, gorevId });
      if (s.success) sonuc.set(s.data.rutinId, s.data);
    }
    return sonuc;
  }, [olaylar, surum]);

  useEffect(() => olaylar.dinle((o) => {
    // Yapılandırma onayı rutinleri açıp kapatabilir; liste tazelenir.
    if (o.type === 'rutin.tetik' || o.type === 'config.degisti') yenile();
    else if (IS_OLAYLARI.has(o.type)) listeyiYenile();
  }), [olaylar]);

  return (
    <div className="sekme-icerigi">
      <div className="sekme-basligi">
        <h2>Rutinler</h2>
        <button type="button" className="ikincil" disabled={liste.yukleniyor} onClick={hepsiniYenile}>Yenile</button>
      </div>
      <HaftalikOzet tazele={ozetSurumu} />
      {liste.hata !== null && <p role="alert" className="hata">{liste.hata}</p>}
      {liste.veri === null && liste.hata === null && <Yukleniyor metin="Rutinler yükleniyor…" satir={3} />}
      {liste.veri?.rutinler.length === 0 && <BosDurum metin="Tanımlı rutin yok." ikon="takvim" />}
      <ul className="gorev-listesi">{liste.veri?.rutinler.map((r) => (
        <RutinSatiri key={r.rutinId} rutin={r} sonTetik={sonTetikler.get(r.rutinId)} yenile={hepsiniYenile} />
      ))}</ul>
    </div>
  );
}

function RutinSatiri({ rutin: r, sonTetik, yenile }: { rutin: RutinKarti; sonTetik: RutinTetikYuku | undefined; yenile: () => void }) {
  const { istemci, kayitModu } = useOfis();
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [sonuc, setSonuc] = useState<{ zaman: number; metin: string } | null>(null);
  const tetikNedeni = sonTetik?.neden === undefined ? undefined : TETIK_NEDENI[sonTetik.neden];

  async function karar(calistir: boolean) {
    if (!r.etkin || r.bekleyenZaman === null || mesgul) return;
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir(calistir ? 'rutin.calistir' : 'rutin.atla',
      { rutinId: r.rutinId, zaman: r.bekleyenZaman }, RutinSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      setHata(hataMetni(s));
    } else {
      setSonuc({ zaman: s.veri.zaman, metin: s.veri.durum === 'calisti' ? 'Telafi görevi oluşturuldu.' : 'Telafi atlandı.' });
    }
    yenile();
  }

  const ton: Ton = r.etkin ? (r.bekleyenZaman !== null ? 'uyari' : 'iyi') : 'durgun';
  return (
    <li className="t-kart" data-ton={ton}>
      <h3 className="rutin-baslik"><DurumNoktasi ton={ton} /> {r.rutinId} · {r.etkin ? 'Etkin' : 'Kapalı'}</h3>
      <p className="rutin-zaman">{r.calisanId}{r.projeId !== undefined && <> · Proje {r.projeId}</>} · {siklikMetni(r)} · Telafi tercihi {TELAFI[r.telafi]}</p>
      {!r.etkin && r.kapaliNedeni !== undefined && <p className="ipucu rutin-neden">{KAPALI_NEDENI[r.kapaliNedeni]}</p>}
      {r.kabulOlcutu !== undefined && r.kabulOlcutu !== '' && <p>Kabul ölçütü: {r.kabulOlcutu}</p>}
      <p>Sonraki tetik {r.sonraki === null ? '—' : zamanMetni(r.sonraki)}</p>
      {sonTetik !== undefined && <p className="ipucu">
        Son tetik {zamanMetni(sonTetik.zaman)} · {TETIK[sonTetik.durum]}{tetikNedeni !== undefined && <> · {tetikNedeni}</>}
      </p>}
      {r.sonIs !== undefined && <p className="ipucu">
        Son başlatılan iş {zamanMetni(r.sonIs.zaman)} · {IS_DURUMU[r.sonIs.durum]} · {r.sonIs.ciktiSayisi} çıktı
      </p>}
      {r.etkin && r.bekleyenZaman !== null && sonuc?.zaman !== r.bekleyenZaman && (
        <div className="uyari-kutusu">
          <p>Telafi kararı bekliyor · {zamanMetni(r.bekleyenZaman)}</p>
          {kayitModu ? <p className="ipucu">Telafi kararı için kayıt modunu kapat.</p> : <div className="satir-dugmeler">
            <button type="button" disabled={mesgul} onClick={() => void karar(true)}>Çalıştır</button>
            <button type="button" className="ikincil" disabled={mesgul} onClick={() => void karar(false)}>Atla</button>
          </div>}
        </div>
      )}
      <p role="status" className="basari">{sonuc?.metin}</p>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
    </li>
  );
}
