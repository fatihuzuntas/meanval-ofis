// ofisDur / günlük tavan aşımında elle görev "yine de çalıştır" tıklaması ister (plan §9.3, §11.1).
import { GOREV_HATA_KODLARI } from '@ofis/contracts';

export function yineGerekliMi(kod: string): boolean {
  return kod === GOREV_HATA_KODLARI.ofisDur || kod === GOREV_HATA_KODLARI.gunlukTavan;
}

export interface YineBekleyen {
  kod: string;
  mesaj: string;
}

export function YineDeCalistirKutusu(
  { bekleyen, mesgul, onOnay, onVazgec }: {
    bekleyen: YineBekleyen;
    mesgul: boolean;
    onOnay: () => void;
    onVazgec: () => void;
  },
) {
  const baslik = bekleyen.kod === GOREV_HATA_KODLARI.gunlukTavan
    ? 'Ofis günlük Claude tavanı aşıldı'
    : 'Claude kullanımı ofis durdurma eşiğinin üstünde';
  return (
    <div className="uyari-kutusu yine-kutusu" role="alert">
      <strong>{baslik}.</strong> {bekleyen.mesaj}
      <div className="satir-dugmeler">
        <button type="button" disabled={mesgul} onClick={onOnay}>Yine de çalıştır</button>
        <button type="button" className="ikincil" disabled={mesgul} onClick={onVazgec}>Vazgeç</button>
      </div>
    </div>
  );
}
