// Önizleme kartı (plan §20.3 madde 2): fiyat, taksitler, tarihler, kamuya görünürlük yan yana;
// ardından müşteri/niyet seçimi ve "Kayda hazırla".
import type { IntakeOnizleme } from '@ofis/contracts';
import { alanEtiketi, degerMetni, taksitSatirlari, type MusteriSecimi } from './intakeYardimci.js';
import { hizmetUyarisi } from './intakeHizmet.js';

export type Niyet = 'teklif_hazirla' | 'is_kabul';

export interface HazirlikSecimi {
  musteri: MusteriSecimi;
  niyet: Niyet;
  yayin: boolean;
}

interface Props {
  onizleme: IntakeOnizleme | null;
  secim: HazirlikSecimi;
  mesgul: boolean;
  /** Bekleyen makbuz / süren ya da biten yazım: seçim ve "Kayda hazırla" kapalı. */
  kilitli?: boolean;
  /** Kayıt modu: kurum adı çizilmez (Y1). */
  kayitModu: boolean;
  onSecim(s: HazirlikSecimi): void;
  onOnizle(): void;
  onHazirla(): void;
}

const SIDDET_ETIKETLERI = { hata: 'Hata', soru: 'Soru', uyari: 'Uyarı' } as const;

export function OnizlemeKarti({ onizleme, secim, mesgul, kilitli = false, kayitModu, onSecim, onOnizle, onHazirla }: Props) {
  // Hizmet kuralı yalnız iş kabul kaydında (host kayitOnizle); teklif niyetinde hizmet yazılmaz.
  const hizmetEngeli = onizleme !== null && secim.niyet === 'is_kabul' ? hizmetUyarisi(onizleme.taslak) : null;
  const engelVar = (onizleme?.sorunlar.some((s) => s.siddet === 'hata') ?? true) || hizmetEngeli !== null;
  const musteriGecerli = secim.musteri.tur === 'mevcut' ? secim.musteri.id !== '' : /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(secim.musteri.slug);
  return (
    <section className="kart" aria-label="Önizleme">
      <h3>Önizleme</h3>
      <button type="button" className="ikincil" disabled={mesgul} onClick={onOnizle}>Önizlemeyi yenile</button>
      {onizleme === null && <p className="ipucu">Önizleme yan etkisizdir: CRM'e ya da ağa hiçbir şey yazılmaz.</p>}
      {onizleme !== null && (
        <>
          <div className="yan-yana onizleme-ozet" role="group" aria-label="Fiyat, taksitler, tarihler ve görünürlük">
            <div>
              <h4>Fiyat</h4>
              <p>{degerMetni('fiyat', onizleme.taslak.fiyat)}</p>
            </div>
            <div className="taksitler">
              <h4>Taksitler</h4>
              {taksitSatirlari(onizleme.taslak).length === 0 ? <p>—</p> : (
                <table>
                  <tbody>
                    {taksitSatirlari(onizleme.taslak).map((t) => (
                      <tr key={t.key}><td>{t.tutar}</td><td>{t.vade}</td><td>{t.aciklama}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div>
              <h4>Tarihler</h4>
              <p>Başlangıç: {degerMetni('baslangic', onizleme.taslak.baslangic)}</p>
              <p>Teslim: {degerMetni('bitis', onizleme.taslak.bitis)}</p>
            </div>
            <div>
              <h4>Kamuya görünürlük</h4>
              <p>{secim.yayin ? 'Teklif kamuya açılır' : 'Kamuya açılmaz'}</p>
            </div>
          </div>
          {hizmetEngeli !== null && <p className="uyari-kutusu" role="status">{hizmetEngeli}</p>}
          {onizleme.eksikler.length > 0 && <p className="uyari-kutusu">Eksik: {[...new Set(onizleme.eksikler.map(alanEtiketi))].join(', ')}</p>}
          {onizleme.sorunlar.length > 0 && (
            <ul aria-label="Sorunlar">
              {onizleme.sorunlar.map((s, i) => <li key={`${s.alan}-${i}`}><strong>{SIDDET_ETIKETLERI[s.siddet]}:</strong> {s.mesaj}</li>)}
            </ul>
          )}
          {!onizleme.kabulTamam && (
            <p className="uyari-kutusu">İş kaydı saklanabilir ama "iş kabul tamamlandı" değildir (iletişim ya da fiyat eksik).</p>
          )}
          <details>
            <summary>Önizleme satırları</summary>
            <ul>{onizleme.satirlar.map((s, i) => <li key={i}>{s}</li>)}</ul>
          </details>
          <fieldset className="hazirlik" disabled={kilitli}>
            <legend>Kayda hazırla</legend>
            {kilitli && <p className="ipucu">Kayıt sürüyor ya da sonucu bekleniyor; seçim değiştirilemez.</p>}
            <label>
              <input type="radio" name="niyet" checked={secim.niyet === 'teklif_hazirla'} onChange={() => onSecim({ ...secim, niyet: 'teklif_hazirla' })} />
              Teklif hazırla
            </label>
            <label>
              <input type="radio" name="niyet" checked={secim.niyet === 'is_kabul'} onChange={() => onSecim({ ...secim, niyet: 'is_kabul' })} />
              İş kabul edildi, kaydet
            </label>
            <label>
              <input type="checkbox" checked={secim.yayin} onChange={(e) => onSecim({ ...secim, yayin: e.target.checked })} />
              Teklifi kamuya aç (ayrı onay etkisi)
            </label>
            <div className="satir-dugmeler">
              <label>
                <input type="radio" name="musteri" checked={secim.musteri.tur === 'yeni'} onChange={() => onSecim({ ...secim, musteri: { tur: 'yeni', slug: '' } })} />
                Yeni müşteri
              </label>
              <label>
                <input type="radio" name="musteri" checked={secim.musteri.tur === 'mevcut'} onChange={() => onSecim({ ...secim, musteri: { tur: 'mevcut', id: '' } })} />
                Mevcut müşteri
              </label>
            </div>
            {secim.musteri.tur === 'yeni' ? (
              <label>Müşteri kısa adı (slug)
                <input value={secim.musteri.slug} onChange={(e) => onSecim({ ...secim, musteri: { tur: 'yeni', slug: e.target.value } })} />
              </label>
            ) : (
              <label>Mevcut müşteri kimliği
                <input value={secim.musteri.id} onChange={(e) => onSecim({ ...secim, musteri: { tur: 'mevcut', id: e.target.value.trim() } })} />
              </label>
            )}
            <p className="ipucu">{kayitModu ? 'Yeni proje her zaman varsayılan kuruma yazılır.' : 'Yeni proje her zaman Meanval kurumuna yazılır.'}</p>
            <button type="button" disabled={mesgul || engelVar || !musteriGecerli} onClick={onHazirla}>Kayda hazırla</button>
          </fieldset>
        </>
      )}
    </section>
  );
}
