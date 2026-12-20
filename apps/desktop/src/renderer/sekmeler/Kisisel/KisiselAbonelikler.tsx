// Kişisel vadeler ve abonelikler (v4 §27.2, d7 Kisisel.tsx:117, d8 KisiselAbonelikler.tsx:195):
// `abonelik.kaydet` (kurum seçicili fatura ekleme), `abonelik.odendi` (dönem kapatma), `abonelik.bagla` (Showcase bağı).
import { useRef, useState } from 'react';
import { AbonelikYazimSonucuSemasi, type KfinansKaydet, type VadeDilimi, type VadeKalemi } from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { AbonelikBaglamaKarti, AbonelikEkleFormu } from '../../ortak/AbonelikYonetimi.js';
import { BosDurum } from '../../tasarim/Durum.js';
import { kalanGunMetni, paraMetni, tarihMetni } from '../../ortak/bicim.js';
import { DilimRozeti } from '../../ortak/vadeGosterim.js';
import { giderParametreleri } from './abonelikGider.js';
import { useDakikalikSaat } from './BugunTakvim.js';
import { finansZarfi } from './kfinansVeri.js';
import { istanbulGunu } from './takvimGosterim.js';

const KISISEL_KURUM = 'kisisel';

/** Başarılı ödeme: kalem görüntüsü ve ödeme günü istek başında alınır. */
interface GiderAdayi {
  anahtar: string;
  kalem: VadeKalemi;
  ad: string;
  gun: string;
}

export interface HaftaOzeti {
  /** Para birimine göre toplam kuruş (ilk görülme sırası korunur). */
  toplamlar: [string, number][];
  tutarsiz: number;
  adet: number;
}

/** İki YYYY-MM-DD günü arasındaki tam gün farkı (hedef - bugun). */
function gunFarki(hedef: string, bugun: string): number {
  return Math.round((Date.parse(`${hedef}T00:00:00Z`) - Date.parse(`${bugun}T00:00:00Z`)) / 86_400_000);
}

/** Host `vadeDilimiBelirle` ile aynı eşikler (renderer host'u içe almaz; testte eşleşme doğrulanır). */
export function dilimBelirle(kalan: number | null): VadeDilimi {
  if (kalan === null) return 'tarih_eksik';
  if (kalan < 0) return 'gecikmis';
  if (kalan === 0) return 'bugun';
  if (kalan <= 7) return 'gun_1_7';
  if (kalan <= 30) return 'gun_8_30';
  return 'ileri';
}

/** Satırın kalan günü ve dilimi tek günden (İstanbul) vadeden türetilir; tarihsizde null / tarih_eksik. */
export function vadeGorunumu(vade: string | null, bugun: string): { kalan: number | null; dilim: VadeDilimi } {
  const kalan = vade === null ? null : gunFarki(vade, bugun);
  return { kalan, dilim: dilimBelirle(kalan) };
}

/**
 * Önümüzdeki 7 gün (kalan 0–6): kişisel, ödeme yönlü, tutarı olan kalemler para birimine göre toplanır.
 * `bugun` verilirse kalan gün vadeden yeniden hesaplanır; yanıt gün değişiminden önce alındıysa eski kalanGun kullanılmaz.
 */
export function haftaOzeti(kalemler: readonly VadeKalemi[], bugun?: string): HaftaOzeti {
  const toplam = new Map<string, number>();
  let tutarsiz = 0;
  let adet = 0;
  for (const k of kalemler) {
    if (k.kurum !== KISISEL_KURUM || k.sinif === 'is' || k.yon !== 'ode') continue;
    const kalan = bugun !== undefined && k.vade !== null ? gunFarki(k.vade, bugun) : k.kalanGun;
    if (kalan === null || kalan < 0 || kalan > 6) continue;
    adet += 1;
    if (k.tutar === undefined) { tutarsiz += 1; continue; }
    toplam.set(k.tutar.paraBirimi, (toplam.get(k.tutar.paraBirimi) ?? 0) + k.tutar.kurus);
  }
  return { toplamlar: [...toplam], tutarsiz, adet };
}

export function KisiselAbonelikler({ kalemler, yenile }: { kalemler: readonly VadeKalemi[]; yenile(): void }) {
  const { istemci, kurumlar } = useOfis();
  const [baglanan, setBaglanan] = useState<VadeKalemi | null>(null);
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [bilgi, setBilgi] = useState<string | null>(null);
  // Başarılı ödemeler (kaynakId + vade çifti): sekme açık kaldıkça her biri kendi "Gidere yaz" düğmesini taşır.
  const [adaylar, setAdaylar] = useState<GiderAdayi[]>([]);
  const kilitli = useRef(new Set<string>());
  const odeniyor = useRef(false);
  // Dakikalık saat: ekran gece boyunca açık kalınca özet yeni güne geçer.
  const simdi = useDakikalikSaat(true);
  const bugun = istanbulGunu(simdi);
  const ozet = haftaOzeti(kalemler, bugun);
  const gorunenAdaylar = adaylar.flatMap((a) => {
    const params = giderParametreleri(a.kalem, a.ad, a.gun);
    return params === null ? [] : [{ aday: a, params }];
  });

  async function gidereYaz(a: GiderAdayi, params: KfinansKaydet) {
    // Aynı aday için eşzamanlı kilit: çift tık tek istek üretir.
    if (kilitli.current.has(a.anahtar)) return;
    kilitli.current.add(a.anahtar);
    setHata(null);
    try {
      const s = await istemci.cagir('kfinans.kaydet', params, finansZarfi({ safeParse: (d) => ({ success: true as const, data: d }) }));
      if (s === null) return;
      if (!s.ok) { setHata(hataMetni(s)); return; }
      setAdaylar((o) => o.filter((x) => x.anahtar !== a.anahtar));
      setBilgi("Gider Kişisel Finans'a yazıldı.");
    } finally {
      kilitli.current.delete(a.anahtar);
    }
  }

  async function odendi(k: VadeKalemi) {
    if (k.vade === null || mesgul || odeniyor.current) return;
    odeniyor.current = true;
    // İstek başındaki kalem görüntüsü ve İstanbul günü: gece yarısı geçse de ödeme günü korunur.
    const kalem = k;
    const gun = istanbulGunu(Date.now());
    const ad = k.etiket ?? k.grup ?? k.tur;
    setMesgul(true);
    setHata(null);
    setBilgi(null);
    try {
      const s = await istemci.cagir('abonelik.odendi', { id: k.kaynakId, vade: k.vade }, AbonelikYazimSonucuSemasi);
      if (s === null) return;
      if (!s.ok) {
        setHata(hataMetni(s));
        return;
      }
      setBilgi('Dönem ödendi olarak işaretlendi.');
      const anahtar = `${k.kaynakId}|${k.vade}`;
      setAdaylar((o) => [...o.filter((x) => x.anahtar !== anahtar), { anahtar, kalem, ad, gun }]);
      yenile();
    } finally {
      odeniyor.current = false;
      setMesgul(false);
    }
  }

  return (
    <section aria-label="Kişisel vadeler">
      <h3>Vadeler</h3>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {bilgi !== null && <p role="status" className="basari">{bilgi}</p>}
      {gorunenAdaylar.length > 0 && (
        <div className="satir-dugmeler">
          {gorunenAdaylar.map(({ aday, params }) => {
            // Tutar etikette: aynı ad ve vadeli iki ödeme ayırt edilsin.
            const etiket = `Gidere yaz · ${aday.ad} · ${paraMetni(params.tutarKurus, params.paraBirimi)} · ${tarihMetni(aday.kalem.vade ?? aday.gun)}`;
            return (
              <button
                key={aday.anahtar}
                type="button"
                className="ikincil kucuk"
                aria-label={etiket}
                onClick={() => void gidereYaz(aday, params)}
              >
                {etiket}
              </button>
            );
          })}
        </div>
      )}
      {ozet.adet > 0 && (
        <p role="status" aria-label="Önümüzdeki 7 gün ödeme özeti" className="ipucu">
          Önümüzdeki 7 gün ödenecek:{' '}
          {ozet.toplamlar.length > 0 && <strong>{ozet.toplamlar.map(([b, kurus]) => paraMetni(kurus, b)).join(' + ')}</strong>}
          {ozet.tutarsiz > 0 && `${ozet.toplamlar.length > 0 ? ' · ' : ''}${ozet.tutarsiz} ödemenin tutarı eksik`}
        </p>
      )}
      {kalemler.length === 0 ? <BosDurum metin="Yaklaşan kişisel vade yok." /> : (
        <table aria-label="Kişisel vade listesi">
          <thead>
            <tr>
              <th scope="col">Kalem</th>
              <th scope="col">Tutar</th>
              <th scope="col">Vade</th>
              <th scope="col">Dilim</th>
              <th scope="col">Eylem</th>
            </tr>
          </thead>
          <tbody>
            {kalemler.map((k) => {
              const ad = k.etiket ?? k.grup ?? k.tur;
              const gorunum = vadeGorunumu(k.vade, bugun);
              return (
                <tr key={`${k.kaynak}-${k.kaynakId}-${k.vade ?? ''}`}>
                  <td>{ad}</td>
                  <td>{k.tutar === undefined ? '—' : paraMetni(k.tutar.kurus, k.tutar.paraBirimi)}</td>
                  <td>{k.vade === null ? 'Tarih eksik' : tarihMetni(k.vade)} <span className="ipucu">{kalanGunMetni(gorunum.kalan)}</span></td>
                  <td><DilimRozeti dilim={gorunum.dilim} /></td>
                  <td>
                    {k.kaynak === 'bill' && (
                      <div className="satir-dugmeler">
                        {k.vade !== null && (
                          <button
                            type="button"
                            className="ikincil kucuk"
                            disabled={mesgul}
                            aria-label={`Ödendi · ${ad}`}
                            onClick={() => void odendi(k)}
                          >
                            Ödendi
                          </button>
                        )}
                        <button
                          type="button"
                          className="ikincil kucuk"
                          disabled={mesgul}
                          aria-expanded={baglanan?.kaynakId === k.kaynakId}
                          aria-label={`Showcase bağı · ${ad}`}
                          onClick={() => setBaglanan((o) => (o?.kaynakId === k.kaynakId ? null : k))}
                        >
                          Showcase bağı
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {baglanan !== null && (
        <AbonelikBaglamaKarti
          fatura={baglanan}
          kapat={() => setBaglanan(null)}
          baglandi={(m) => { setBaglanan(null); setBilgi(m); yenile(); }}
        />
      )}

      <AbonelikEkleFormu
        kurumlar={kurumlar}
        varsayilanKurum={KISISEL_KURUM}
        kaydedildi={(m) => { setBilgi(m); yenile(); }}
      />
    </section>
  );
}
