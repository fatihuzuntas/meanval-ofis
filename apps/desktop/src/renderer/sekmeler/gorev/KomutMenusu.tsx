// Yanıt kutusunda Claude komutları menüsü: seçim metin kutusunu "/komut " ile doldurur; gönderim kullanıcıdadır.
import { useId } from 'react';
import './kosuBilgisi.css';

export const KOMUTLAR: readonly { ad: string; aciklama: string }[] = [
  { ad: '/compact', aciklama: 'Konuşma bağlamını özetler' },
  { ad: '/context', aciklama: 'Bağlam kullanımını gösterir' },
  { ad: '/usage', aciklama: 'Kullanım ve limit durumunu gösterir' },
  { ad: '/init', aciklama: 'Projeye CLAUDE.md hazırlar' },
  { ad: '/security-review', aciklama: 'Bekleyen değişikliklerde güvenlik taraması yapar' },
];

export function KomutMenusu({ sec, pasif }: { sec: (komut: string) => void; pasif: boolean }) {
  const kimlik = useId();
  return (
    <label className="komut-menusu" htmlFor={`${kimlik}-komut`}>
      <span className="ipucu">Komutlar</span>
      <select
        id={`${kimlik}-komut`} value="" disabled={pasif}
        onChange={(e) => { if (e.target.value !== '') sec(`${e.target.value} `); }}
      >
        <option value="">Komut seç…</option>
        {KOMUTLAR.map((k) => <option key={k.ad} value={k.ad}>{`${k.ad} · ${k.aciklama}`}</option>)}
      </select>
    </label>
  );
}
