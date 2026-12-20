// Uygulama kabuğu: üst bant (Mac durumu, kayıt modu, push uyarısı), alt gezinme, ekran başlığı.
import type { ReactElement, ReactNode } from 'react';
import { hassasGorunurMu, modRevUyarisiVarMi } from '../cekirdek/durum.js';
import { useAnlik, useGezinme, useSimdi, useTarayici, type EkranAdi } from './CepBaglami.js';
import { Ikon, type IkonAdi } from './Ikon.js';
import { saatMetni, Serit } from './Rozet.js';

export function MacDurumu(): ReactElement {
  const a = useAnlik();
  if (a.baglanti === 'iptal' || a.eslesme === 'iptal') {
    return (
      <p className="c-mac" data-ton="hata">
        <Ikon ad="carpi" /> Cihaz iptal edildi
      </p>
    );
  }
  if (a.baglanti !== 'canli') {
    return (
      <p className="c-mac" data-ton="bilinmiyor">
        <Ikon ad="bulut" /> Röleye bağlanıyor…
      </p>
    );
  }
  if (a.mac.cevrimici) {
    return (
      <p className="c-mac" data-ton="iyi">
        <Ikon ad="onay" /> Mac çevrimiçi
      </p>
    );
  }
  const son = a.mac.sonGorulme === null ? '' : ` · son ${saatMetni(a.mac.sonGorulme)}`;
  return (
    <p className="c-mac" data-ton="uyari">
      <Ikon ad="saat" /> Mac çevrimdışı{son}
    </p>
  );
}

export function UstBant(): ReactElement {
  const a = useAnlik();
  const simdi = useSimdi();
  const tarayici = useTarayici();
  const izin = tarayici.bildirimIzni();
  const { git } = useGezinme();
  return (
    <header className="c-ust">
      <div className="c-ust-satir">
        <span className="c-marka" aria-hidden="true" />
        <strong className="c-ust-ad">Meanval</strong>
        <MacDurumu />
      </div>
      {a.kayit.acik ? (
        <Serit ton="uyari" ikon="kalkan" rol="status">
          Kayıt modu açık — ayrıntılar gizli, yalnız nötr içerik.
        </Serit>
      ) : !hassasGorunurMu(a, simdi) && a.bugun !== null ? (
        <Serit ton="bilinmiyor" ikon="kalkan">
          Mac’e ulaşılamadı; kişisel ayrıntılar gizli.
        </Serit>
      ) : null}
      {modRevUyarisiVarMi(a) ? (
        <button type="button" className="c-serit-dugme" onClick={() => git('ayarlar')}>
          <Ikon ad="ucgen" /> Mac’ten eski sürüm bilgisi geliyor; güncellemeler gelmeyebilir. Ayarlar’da önce “Şimdi eşitle”yi dene; sürerse “Bu cihazı unut” ile yeniden eşle.
        </button>
      ) : null}
      {izin === 'default' || izin === 'denied' ? (
        <button type="button" className="c-serit-dugme" onClick={() => git('ayarlar')}>
          <Ikon ad="zil" /> {izin === 'denied' ? 'Bildirimler engelli — hatırlatmalar gelmez' : 'Hatırlatmalar için bildirimleri aç'}
        </button>
      ) : null}
    </header>
  );
}

const SEKMELER: readonly { ekran: EkranAdi; etiket: string; ikon: IkonAdi }[] = [
  { ekran: 'bugun', etiket: 'Bugün', ikon: 'gunes' },
  { ekran: 'isver', etiket: 'İş ver', ikon: 'gonder' },
  { ekran: 'gorevler', etiket: 'Görevler', ikon: 'liste' },
  { ekran: 'soru', etiket: 'Soru', ikon: 'mesaj' },
  { ekran: 'daha', etiket: 'Daha fazla', ikon: 'daha' },
];

const DAHA_EKRANLARI: ReadonlySet<EkranAdi> = new Set(['daha', 'projeler', 'onaylar', 'ortamlar', 'ayarlar']);

export function AltGezinme(): ReactElement {
  const { ekran, git } = useGezinme();
  const a = useAnlik();
  const bekleyenOnay = a.onaylar?.kartlar.length ?? 0;
  return (
    <nav className="c-alt" aria-label="Ana gezinme">
      <ul>
        {SEKMELER.map((s) => {
          const etkin = s.ekran === ekran || (s.ekran === 'daha' && DAHA_EKRANLARI.has(ekran));
          return (
            <li key={s.ekran}>
              <button
                type="button"
                className="c-sekme"
                aria-current={etkin ? 'page' : undefined}
                onClick={() => git(s.ekran)}
              >
                <Ikon ad={s.ikon} boyut={24} />
                <span>{s.etiket}</span>
                {s.ekran === 'daha' && bekleyenOnay > 0 ? (
                  <span className="c-sekme-sayi" aria-label={`${bekleyenOnay} bekleyen onay`}>
                    {bekleyenOnay}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function EkranBasligi(p: { baslik: string; geri?: EkranAdi; children?: ReactNode }): ReactElement {
  const { git } = useGezinme();
  return (
    <div className="c-ekran-ust">
      {p.geri === undefined ? null : (
        <button type="button" className="c-ikon-dugme" aria-label="Geri" onClick={() => git(p.geri ?? 'bugun')}>
          <Ikon ad="geri" boyut={20} />
        </button>
      )}
      <h1 className="c-ekran-baslik">{p.baslik}</h1>
      {p.children}
    </div>
  );
}

export function Bolum(p: { baslik: string; ikon?: IkonAdi; children: ReactNode; ek?: ReactNode }): ReactElement {
  return (
    <section className="c-bolum" aria-label={p.baslik}>
      <div className="c-bolum-ust">
        <h2 className="c-bolum-baslik">
          {p.ikon === undefined ? null : <Ikon ad={p.ikon} />} {p.baslik}
        </h2>
        {p.ek}
      </div>
      {p.children}
    </section>
  );
}
