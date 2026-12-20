// Fiyat kalemi düzenleyicisi: ek iş ve yeni site formları ortak kullanır. Efor bandı isteğe bağlı.
import { EforBandiSemasi, FIYAT_KALEMLERI, KalemKoduSemasi, KarmasiklikSemasi, type FiyatGirdisi } from '@ofis/contracts';

export type Kalem = FiyatGirdisi['kalemler'][number];
export const yeniKalem = (): Kalem => ({ kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' });

export function KalemListesi({ kalemler, degisti }: { kalemler: Kalem[]; degisti: (k: Kalem[]) => void }) {
  const guncelle = (i: number, f: (x: Kalem) => Kalem) => degisti(kalemler.map((x, j) => (j === i ? f(x) : x)));
  return <>{kalemler.map((k, i) => <div className="t-kart" key={i}><label>Kalem <select value={k.kalem} onChange={(e) => { const v = KalemKoduSemasi.safeParse(e.target.value); if (v.success) guncelle(i, (x) => ({ ...x, kalem: v.data })); }}>{KalemKoduSemasi.options.map((v) => <option key={v} value={v}>{FIYAT_KALEMLERI[v].etiket}</option>)}</select></label><label>Adet <input type="number" min={1} max={20} value={k.adet} onChange={(e) => guncelle(i, (x) => ({ ...x, adet: Number(e.target.value) }))} /></label><label>Karmaşıklık <select value={k.karmasiklik} onChange={(e) => { const v = KarmasiklikSemasi.safeParse(e.target.value); if (v.success) guncelle(i, (x) => ({ ...x, karmasiklik: v.data })); }}>{KarmasiklikSemasi.options.map((v) => <option key={v}>{v}</option>)}</select></label><label>Efor bandı <select value={k.eforBandi ?? ''} onChange={(e) => { const v = EforBandiSemasi.safeParse(e.target.value); guncelle(i, (x) => { if (v.success) return { ...x, eforBandi: v.data }; const rest = { ...x }; delete rest.eforBandi; return rest; }); }}><option value="">Seçme</option>{EforBandiSemasi.options.map((v) => <option key={v}>{v}</option>)}</select></label><button type="button" onClick={() => degisti(kalemler.filter((_, j) => i !== j))}>Sil</button></div>)}<button type="button" disabled={kalemler.length >= 20} onClick={() => degisti([...kalemler, yeniKalem()])}>Kalem ekle</button></>;
}
