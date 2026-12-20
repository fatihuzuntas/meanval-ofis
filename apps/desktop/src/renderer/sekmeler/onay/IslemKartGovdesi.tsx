// İşlem kartları gövdesi (ödeme silme, teklif düzeltme, proje taksidi, ödendi işareti): hedef kayıt açılış anlığından, tek Showcase yazımının özeti.
import type { OdemeOdendiVerisi, OdemeSilmeVerisi, ProjeTaksidiVerisi, TeklifDuzeltmeVerisi } from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../../ortak/bicim.js';
import { teklifSetMetinleri } from '../musteriler/eksikler/islemMantik.js';

type IslemVerisi = OdemeSilmeVerisi | TeklifDuzeltmeVerisi | ProjeTaksidiVerisi | OdemeOdendiVerisi;

export function IslemKartGovdesi({ veri }: { veri: IslemVerisi }) {
  switch (veri.tur) {
    case 'odeme_silme':
      return (
        <div className="kayit-kart">
          <p>Açık alacak silinecek{veri.acilis === undefined ? '' : `: ${veri.acilis.aciklama || 'Açıklamasız ödeme'}`} · Sebep: {veri.sebep}</p>
        </div>
      );
    case 'teklif_duzeltme':
      return (
        <div className="kayit-kart">
          <p className="t-meta">Teklif güncellenecek{veri.acilis === undefined ? '' : `: ${veri.acilis.baslik}`}</p>
          <ul>{teklifSetMetinleri(veri.set).map((m) => <li key={m}>{m}</li>)}</ul>
        </div>
      );
    case 'proje_taksidi': {
      const para = veri.acilis?.paraBirimi ?? 'TRY';
      return (
        <div className="kayit-kart">
          <p className="t-meta">{veri.acilis === undefined ? 'Teklif' : veri.acilis.baslik || 'Başlıksız teklif'} · Toplam {paraMetni(veri.toplamKurus, para)}</p>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th scope="col">Vade</th><th scope="col">Tutar</th><th scope="col">Açıklama</th></tr></thead>
              <tbody>
                {veri.taksitler.map((t) => (
                  <tr key={t.anahtar}><td>{tarihMetni(t.vade)}</td><td>{paraMetni(t.tutarKurus, para)}</td><td>{t.aciklama ?? '—'}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }
    case 'odeme_odendi': {
      const a = veri.acilis;
      return (
        <div className="kayit-kart">
          <p>
            {a === undefined ? 'Alacak' : a.aciklama || 'Açıklamasız ödeme'}
            {a?.tutarKurus != null && ` · ${paraMetni(a.tutarKurus, a.paraBirimi)}`}
          </p>
          <p className="t-meta">Ödeme tarihi {tarihMetni(veri.tarih)} · Dekont {veri.dekont ?? '—'}</p>
        </div>
      );
    }
    default:
      return null;
  }
}
