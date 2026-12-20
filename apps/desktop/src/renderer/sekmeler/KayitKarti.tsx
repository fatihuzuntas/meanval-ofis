// Kayıt kartı (plan §20.3 madde 3): taslak → önizleme → onay_bekliyor → kaydediliyor → kaydedildi | hata.
// "Kaydedildi" yalnız host `asama: kaydedildi` derse ve CRM hatası yoksa görünür. Yerel proje kurulumu
// hatası (`proje_kurulumu_bekliyor`) CRM başarısını bozmaz; ayrı uyarı ve "Kurulumu yeniden dene" gösterilir.
// Kayıt modunda CRM'e yazan düğmeler kapalıdır (F3); Reddet serbest.
import type { IntakeKayitDurumu } from '@ofis/contracts';
import { hataMetniKodlu, KAYIT_MODU_ONAY_METNI } from './intakeYardimci.js';

export type IkinciIsKarari = 'append_proposal_payments' | 'vazgec';

interface Props {
  kayit: IntakeKayitDurumu | null;
  mesgul: boolean;
  /** Kayıt modu: "Onayla" ve "Aynı kayıtla yeniden dene" kapalı (host da `kayit_modu` ile reddeder). */
  kayitModu: boolean;
  onKaydet(): void;
  onReddet(): void;
  onIkinciIs(karar: IkinciIsKarari): void;
  onKurulumDene(): void;
  onMevcutMusteriyle(id: string): void;
}

const KURULUM_HATASI = 'proje_kurulumu_bekliyor';

const ASAMA_ETIKETLERI: Readonly<Record<IntakeKayitDurumu['asama'], string>> = {
  taslak: 'Taslak',
  onizleme: 'Önizleme',
  onay_bekliyor: 'Onay bekliyor',
  kaydediliyor: 'CRM\'e yazılıyor',
  kaydedildi: 'CRM kaydı tamam',
  hata: 'Kayıt başarısız',
};

const ETKI_ETIKETLERI: Readonly<Record<string, string>> = {
  'db.canli': 'Canlı CRM veritabanına yazılır',
  yayin: 'Teklif kamuya açılır',
};

const NIYET_ETIKETLERI: Readonly<Record<string, string>> = {
  teklif_hazirla: 'Teklif hazırla',
  is_kabul: 'İş kabul edildi, kaydet',
  append_proposal_payments: 'Yalnız yeni teklif ve ödeme satırları ekle',
};

function HataBolumu({ kayit, onMevcutMusteriyle }: { kayit: IntakeKayitDurumu; onMevcutMusteriyle(id: string): void }) {
  const hata = kayit.hata;
  // Kurulum hatası CRM hatası değildir; başarı bölümünde ayrıca gösterilir.
  if (hata === undefined || hata.kod === KURULUM_HATASI) return null;
  return (
    <div role="alert" className="kart-hata">
      <p>{hataMetniKodlu(hata.kod)}</p>
      {hata.tekrarSonraSn !== undefined && <p>{hata.tekrarSonraSn} sn sonra yeniden deneyebilirsiniz.</p>}
      {hata.httpDurum !== undefined && <p className="ipucu">HTTP {hata.httpDurum}{hata.istekId !== undefined ? ` · istek ${hata.istekId}` : ''}</p>}
      {hata.onerilenMusteriId !== undefined && (
        <p>
          Benzer bir mevcut müşteri bulundu.{' '}
          <button type="button" className="ikincil" onClick={() => onMevcutMusteriyle(hata.onerilenMusteriId ?? '')}>
            Mevcut müşteriyle yeniden hazırla
          </button>
        </p>
      )}
      {hata.mevcutProjeDetayId !== undefined && <p>Bu müşteri için proje detayı zaten var; mevcut kayıt değiştirilmedi.</p>}
    </div>
  );
}

export function KayitKarti({ kayit, mesgul, kayitModu, onKaydet, onReddet, onIkinciIs, onKurulumDene, onMevcutMusteriyle }: Props) {
  if (kayit === null) {
    return (
      <section className="kart" aria-label="Kayıt kartı">
        <h3>Kayıt kartı</h3>
        <p className="ipucu">Önizlemeyi inceledikten sonra "Kayda hazırla" ile onay kartı oluşur.</p>
      </section>
    );
  }
  const { kart, asama, hata } = kayit;
  const crmHatasi = hata !== undefined && hata.kod !== KURULUM_HATASI;
  const basarili = asama === 'kaydedildi' && !crmHatasi;
  const onayBekliyor = asama === 'onay_bekliyor' && kart !== undefined && hata === undefined;
  const yazimYok = asama !== 'kaydedildi' && asama !== 'kaydediliyor';
  // Host `ikinciIs`'i `asama: hata` ile (409) döndürür; karar kartın kimliğiyle verilir.
  const ikinciIsKarari = kayit.ikinciIs !== undefined && kart !== undefined && yazimYok;
  // Sonucu belirsiz yazım (zaman aşımı/5xx → `tekrar`) ya da erişimsiz taslak: aynı anahtarla yeniden dene.
  const yenidenDene = !ikinciIsKarari && kart !== undefined && yazimYok && (kayit.tekrar || (asama === 'taslak' && hata !== undefined));
  const rozet = kayit.tekrar && yazimYok ? 'Sonuç belirsiz' : crmHatasi ? ASAMA_ETIKETLERI.hata : ASAMA_ETIKETLERI[asama];
  return (
    <section className="kart" aria-label="Kayıt kartı" aria-live="polite">
      <h3>Kayıt kartı <span className={`rozet ${basarili ? 'yesil' : kayit.tekrar && yazimYok ? 'sari' : crmHatasi ? 'kirmizi' : 'gri'}`}>{rozet}</span></h3>
      <HataBolumu kayit={kayit} onMevcutMusteriyle={onMevcutMusteriyle} />
      {kart !== undefined && (asama === 'onay_bekliyor' || asama === 'kaydediliyor' || ikinciIsKarari || yenidenDene) && (
        <div>
          <p><strong>{NIYET_ETIKETLERI[kart.niyet] ?? kart.niyet}</strong> · özet {kart.hash.slice(0, 8)}</p>
          {kart.etkiler.length > 0 && (
            <ul aria-label="Onayın etkileri">
              {kart.etkiler.map((e) => <li key={e}>{ETKI_ETIKETLERI[e] ?? e}</li>)}
            </ul>
          )}
          {kart.proje !== undefined && <p>Proje: {kart.proje.id}</p>}
          {kart.teklif !== undefined && (
            <details>
              <summary>Teklif ayrıntısı</summary>
              <pre>{JSON.stringify(kart.teklif, null, 2)}</pre>
            </details>
          )}
        </div>
      )}
      {asama === 'kaydediliyor' && <p role="status">CRM'e yazılıyor, lütfen bekleyin…</p>}
      {ikinciIsKarari && (
        <div className="ikinci-is" role="group" aria-label="Aynı müşteride ikinci iş">
          <p>Bu müşterinin proje detayı zaten kayıtlı. Mevcut proje detayı değiştirilmez; seçim yapmadan kayıt olmaz.</p>
          <div className="satir-dugmeler">
            <button type="button" disabled={mesgul} onClick={() => onIkinciIs('append_proposal_payments')}>
              Yalnız teklif ve ödeme ekle
            </button>
            <button type="button" className="ikincil" disabled={mesgul} onClick={() => onIkinciIs('vazgec')}>Vazgeç</button>
          </div>
        </div>
      )}
      {yenidenDene && (
        <div className="uyari-kutusu" role="group" aria-label="Belirsiz yazım">
          <p>Önceki yazımın sonucu belirsiz; CRM'e ulaşmış olabilir. Aynı kayıtla yeniden denemek ikinci bir kayıt açmaz.</p>
          <button type="button" disabled={mesgul || kayitModu} onClick={onKaydet}>Aynı kayıtla yeniden dene</button>
          {kayitModu && <p className="ipucu">{KAYIT_MODU_ONAY_METNI}</p>}
        </div>
      )}
      {onayBekliyor && kayit.ikinciIs === undefined && !kayit.tekrar && (
        <>
          <div className="satir-dugmeler">
            <button type="button" disabled={mesgul || kayitModu} onClick={onKaydet} aria-describedby={kayitModu ? 'kayit-karti-onay-kapali' : undefined}>
              Onayla ve CRM'e yaz
            </button>
            <button type="button" className="ikincil" disabled={mesgul} onClick={onReddet}>Reddet</button>
          </div>
          {kayitModu && <p id="kayit-karti-onay-kapali" className="ipucu">{KAYIT_MODU_ONAY_METNI}</p>}
        </>
      )}
      {basarili && (
        <div role="status">
          <p className="basari">CRM'e kaydedildi.</p>
          {kayit.kurulum === KURULUM_HATASI && (
            <div className="uyari-kutusu" role="alert">
              <p>Proje kurulumu bekliyor; yerel proje kaydı yazılamadı. CRM kaydı etkilenmedi.</p>
              <button type="button" disabled={mesgul} onClick={onKurulumDene}>Kurulumu yeniden dene</button>
            </div>
          )}
          {kayit.kurulum === 'hazir' && <p>Proje hazır{kayit.projeId !== undefined ? `: ${kayit.projeId}` : ''}.</p>}
        </div>
      )}
      {(asama === 'taslak' || asama === 'onizleme') && hata === undefined && !kayit.tekrar && <p className="ipucu">Onay kartı henüz hazır değil.</p>}
    </section>
  );
}
