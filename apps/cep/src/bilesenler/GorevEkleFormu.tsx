// Bugün: Google Tasks'a yeni görev ekleme formu (başlık zorunlu, gün isteğe bağlı).
import { useId, useState, type FormEvent, type ReactElement } from 'react';
import { useAnlik, useIstemci } from './CepBaglami.js';
import { Ikon } from './Ikon.js';
import { DurumRozeti, kodMetni } from './Rozet.js';

export function GorevEkleFormu(p: { devreDisi: boolean }): ReactElement {
  const istemci = useIstemci();
  const a = useAnlik();
  const kimlik = useId();
  const [baslik, setBaslik] = useState('');
  const [gun, setGun] = useState('');
  const [islemId, setIslemId] = useState<string | null>(null);
  const [gonderiliyor, setGonderiliyor] = useState(false);
  const kayit = islemId === null ? undefined : a.islemler[islemId];
  const gonder = (e: FormEvent): void => {
    e.preventDefault();
    const temiz = baslik.trim();
    if (temiz === '' || p.devreDisi || gonderiliyor) return;
    setGonderiliyor(true);
    istemci.gorevEkle(temiz, gun === '' ? undefined : gun).then(
      (id) => {
        setIslemId(id);
        setBaslik('');
        setGun('');
        setGonderiliyor(false);
      },
      () => setGonderiliyor(false),
    );
  };
  return (
    <form className="c-form" onSubmit={gonder} aria-label="Görev ekle">
      <label htmlFor={`${kimlik}-baslik`} className="t-meta">
        Yeni görev
      </label>
      <input
        id={`${kimlik}-baslik`}
        type="text"
        maxLength={300}
        value={baslik}
        placeholder="Görev başlığı"
        disabled={p.devreDisi}
        onChange={(e) => setBaslik(e.target.value)}
      />
      <label htmlFor={`${kimlik}-gun`} className="t-meta">
        Gün (isteğe bağlı)
      </label>
      <input id={`${kimlik}-gun`} type="date" value={gun} disabled={p.devreDisi} onChange={(e) => setGun(e.target.value)} />
      <div className="c-eylemler">
        <button type="submit" className="c-dugme c-dugme-ana" disabled={p.devreDisi || gonderiliyor || baslik.trim() === ''}>
          <Ikon ad="gonder" /> Görev ekle
        </button>
      </div>
      {p.devreDisi ? <p className="t-meta">Kasa kilitli ya da bağlantı yok; görev eklenemez.</p> : null}
      {kayit === undefined ? null : kayit.durum === 'gonderiliyor' ? (
        <DurumRozeti ton="durgun" ikon="telefon" etiket="Gönderiliyor" />
      ) : kayit.durum === 'rolede' ? (
        <DurumRozeti ton="uyari" ikon="bulut" etiket="Kuyrukta — Mac uyanınca işlenir" />
      ) : kayit.durum === 'tamam' || kayit.durum === 'zaten' ? (
        <DurumRozeti ton="iyi" etiket="Görev eklendi" />
      ) : (
        <DurumRozeti ton="hata" etiket={kodMetni(kayit.kod) ?? 'İşlenemedi'} />
      )}
    </form>
  );
}
