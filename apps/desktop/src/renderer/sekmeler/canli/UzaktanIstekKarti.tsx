// Telefondan (`/çalıştır`) gelen, masaüstü onayı bekleyen çalıştırma isteği kartı (OnayKarti deseni):
// tek tıkla İzin ver / Reddet; komut, çağırdığı betik gövdeleri ve beyaz liste nedeni birebir gösterilir,
// düzenletilmez. Kayıt modunda hiçbiri çizilmez, izin kapalı.
import { useState } from 'react';
import type { UzaktanIstek, UzaktanIstekKararSonucu, UzaktanIstekNedeni } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { zamanMetni } from '../../ortak/bicim.js';

export const UZAKTAN_NEDEN_ETIKETLERI: Readonly<Record<UzaktanIstekNedeni, string>> = {
  dis_eylem: 'Komut telefondan başlatmak için güvenli sayılan listede değil (dış eylem içerebilir).',
  kurulum_gerekli: 'Kurulum gerekiyor (bağımlılıklar ya da .env eksik).',
  yerelde_degil: "Proje bu Mac'te yerel değil; önce Projeler sekmesinden klonla.",
  onkosul: 'Profilin önkoşulu var; telefondan başlatılmaz.',
  onay_gerekli: 'Profil telefondan başlatmaya açık işaretlenmemiş.',
  plan_degisti: 'Başlatma planı denetimden sonra değişti; güncel plan aşağıda.',
};

export const UZAKTAN_SONUC_METINLERI: Readonly<Record<UzaktanIstekKararSonucu['durum'], string>> = {
  baslatildi: 'Başlatıldı. Süreç Projeler sekmesinde izlenir.',
  reddedildi: 'Reddedildi.',
  zaten_calisiyor: 'Zaten çalışıyor.',
  kurulum_gerekli: 'Kurulum gerekli: önce Projeler sekmesinden kur, sonra yeniden izin ver.',
  yerelde_degil: "Proje bu Mac'te yerel değil: önce Projeler sekmesinden klonla.",
};

/** Kararın kartta görünen sonucu; `kapali` → istek host'ta kapandı, düğmeler kalkar. */
export interface UzaktanKararDurumu {
  metin: string;
  hata: boolean;
  kapali: boolean;
}

export function UzaktanIstekKarti({ istek, durum, onKarar }: {
  istek: UzaktanIstek;
  durum: UzaktanKararDurumu | null;
  onKarar: (istek: UzaktanIstek, karar: 'onayla' | 'reddet') => Promise<void>;
}) {
  const { kayitModu } = useOfis();
  const [mesgul, setMesgul] = useState(false);

  async function karar(k: 'onayla' | 'reddet') {
    if (mesgul) return;
    setMesgul(true);
    try { await onKarar(istek, k); } finally { setMesgul(false); }
  }

  return (
    <li className="kart onay-karti" aria-label="Telefondan çalıştırma isteği">
      <h3>
        <span className="rozet sari">{durum?.kapali ? 'Kapandı' : 'Onay bekliyor'}</span>
        Telefondan çalıştır: {istek.projeId} · {istek.profilId}
        <span className="ipucu">{zamanMetni(istek.ts)}</span>
      </h3>
      <p>{UZAKTAN_NEDEN_ETIKETLERI[istek.neden]}</p>
      {kayitModu
        ? <p className="ipucu">Kayıt modunda komut gizli; yalnız reddedebilirsin.</p>
        : <>
            {istek.guvenlikNedeni !== null && <p className="ipucu">Güvenlik denetimi: {istek.guvenlikNedeni}</p>}
            {istek.plan !== null && <>
              <pre className="eylem-komut" aria-label="Çalışacak komut">{istek.plan.komut}</pre>
              <p className="ipucu">Klasör: <code>{istek.plan.cwd}</code></p>
              {istek.plan.betikler.map((b) => (
                <div key={b.ad}>
                  <p className="ipucu">package.json betiği <code>{b.ad}</code>:</p>
                  <pre className="eylem-komut" aria-label={`Betik gövdesi: ${b.ad}`}>{b.govde}</pre>
                </div>
              ))}
            </>}
          </>}
      {istek.plan?.eksik === true
        ? <p role="alert" className="hata">
            Çağrılan package.json betiklerinin tamamı kartta gösterilemiyor (çok sayıda, çok uzun ya da çok derin).
            Onaylanamaz: önce package.json betiklerini sadeleştir ya da reddet.
          </p>
        : !istek.onaylanabilir && <p className="ipucu">Onaylanabilir plan yok; Projeler sekmesinden başlat ya da reddet.</p>}
      {durum !== null && (
        durum.hata
          ? <p role="alert" className="hata">{durum.metin}</p>
          : <p role="status" className="basari">{durum.metin}</p>
      )}
      {durum?.kapali !== true && (
        <div className="satir-dugmeler">
          <button type="button" disabled={mesgul || kayitModu || !istek.onaylanabilir} onClick={() => void karar('onayla')}>İzin ver</button>
          <button type="button" className="ikincil" disabled={mesgul} onClick={() => void karar('reddet')}>Reddet</button>
        </div>
      )}
    </li>
  );
}
