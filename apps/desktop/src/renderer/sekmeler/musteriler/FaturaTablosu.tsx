import type { MusteriFaturaSatiri } from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../../ortak/bicim.js';
import { BosDurum } from '../../tasarim/Durum.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { BELGE_TURU_ETIKETLERI, FATURA_DURUM_ETIKETLERI } from '../finans/faturaGosterim.js';
export function FaturaTablosu({ faturalar }: { faturalar: readonly MusteriFaturaSatiri[] }) {
  if (faturalar.length === 0) return <BosDurum metin="Fatura kaydı yok." />;
  return <div className="tablo-kaydirma musteri-tablo-kabi" role="region" aria-label="Faturalar tablosu" tabIndex={0}><table className="musteri-tablo"><thead><tr><th scope="col">Tür</th><th scope="col">Durum</th><th scope="col">Belge no</th><th scope="col">Tarih</th><th scope="col">Toplam</th><th scope="col">Alacak</th></tr></thead><tbody>{faturalar.map((f) => <tr key={f.id} className={f.kaynaktaSilindi ? 'musteri-silindi' : undefined}><th scope="row">{BELGE_TURU_ETIKETLERI[f.tur]}{f.kaynaktaSilindi && <DurumRozeti ton="hata" etiket="Kaynakta silindi" kucuk />}</th><td><DurumRozeti ton={f.durum === 'kesildi' ? 'iyi' : 'durgun'} etiket={FATURA_DURUM_ETIKETLERI[f.durum]} kucuk /></td><td>{f.belgeNo ?? '—'}</td><td>{f.belgeTarihi === null ? '—' : tarihMetni(f.belgeTarihi)}</td><td>{f.toplam === null ? '—' : paraMetni(f.toplam.kurus, f.toplam.paraBirimi)}</td><td>{f.odemeAdedi}</td></tr>)}</tbody></table></div>;
}
