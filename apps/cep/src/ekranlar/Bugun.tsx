// Bugün (açılış): iki büyük eylem, sıradaki hatırlatma, yapılacaklar, rutinler, takvim, vadeler, onay sayısı.
// Hassas sınıflı metinler yalnız tazelik kuralı izin verirken gösterilir (§11).
import { useState, type ReactElement } from 'react';
import { hassasGorunurMu, type BugunPaketi } from '../cekirdek/durum.js';
import { useAnlik, useGezinme, useIstemci, useSimdi } from '../bilesenler/CepBaglami.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { Bolum } from '../bilesenler/Kabuk.js';
import { bugunGunu, etkinlikDurumlari, gunMetni, metin, type Grup } from './bugunYardimci.js';
import { DurumRozeti, IslemDurumu, saatMetni, Serit, tarihSaatMetni } from '../bilesenler/Rozet.js';
import { Yapilacaklar } from './Yapilacaklar.js';

type Hatirlatma = BugunPaketi['hatirlatmalar'][number];

const EYLEM_ETIKETI = { aldim: 'Aldım', ertele: 'Ertele', atla: 'Atla' } as const;

function SiradakiHatirlatma(p: { h: Hatirlatma; hassas: boolean }): ReactElement {
  const istemci = useIstemci();
  const a = useAnlik();
  const [islemId, setIslemId] = useState<string | null>(null);
  const { h } = p;
  const ayrinti = p.hassas ? [h.ad, h.doz].filter((x) => x !== undefined && x !== '').join(' · ') : '';
  return (
    <article className="c-kart c-hatirlatma" data-vurgu="saglik">
      <div className="c-kart-ust">
        <Ikon ad="kalp" boyut={20} />
        <h3 className="c-kart-baslik">
          {h.dilim === '' ? 'Hatırlatma' : h.dilim} · {saatMetni(h.zaman)}
        </h3>
      </div>
      {ayrinti === '' ? (
        <p className="t-meta">{p.hassas ? h.durum : 'Ayrıntılar gizli'}</p>
      ) : (
        <p className="c-govde">{ayrinti}</p>
      )}
      <div className="c-eylemler">
        {h.eylemler.map((e) => (
          <button
            key={e}
            type="button"
            className={e === 'aldim' ? 'c-dugme c-dugme-ana' : 'c-dugme'}
            disabled={islemId !== null}
            onClick={() => void istemci.hatirlatmaEylem(h.id, h.revizyon, e).then(setIslemId)}
          >
            {EYLEM_ETIKETI[e]}
          </button>
        ))}
      </div>
      <IslemDurumu kayit={islemId === null ? undefined : a.islemler[islemId]} />
    </article>
  );
}

const RUTIN_DURUMU: Readonly<Record<string, string>> = { telafi_bekliyor: 'Telafi bekliyor', planli: 'Planlı' };

type Vade = BugunPaketi['vadeler'][number];
const VADE_GRUPLARI: readonly Exclude<Grup, 'Tarihsiz'>[] = ['Gecikti', 'Bugün', 'Yaklaşan'];

/** Vade günü (`YYYY-AA-GG`) mevcut İstanbul gününe göre gruplanır. */
function vadeGrubu(v: Vade, gun: string): Exclude<Grup, 'Tarihsiz'> {
  return v.tarih < gun ? 'Gecikti' : v.tarih === gun ? 'Bugün' : 'Yaklaşan';
}

function Vadeler(p: { b: BugunPaketi; hassas: boolean; gun: string }): ReactElement {
  if (p.b.vadeler.length === 0) return <p className="t-bos">Yaklaşan vade yok.</p>;
  const gruplar = VADE_GRUPLARI.map((ad) => ({
    ad,
    ogeler: p.b.vadeler
      .filter((v) => vadeGrubu(v, p.gun) === ad)
      .sort((x, y) => (x.tarih < y.tarih ? -1 : x.tarih > y.tarih ? 1 : 0)),
  })).filter((g) => g.ogeler.length > 0);
  return (
    <>
      {gruplar.map((g) => (
        <section key={g.ad}>
          <h4 className="t-meta">{g.ad}</h4>
          <ul className="c-liste">
            {g.ogeler.map((v) => (
              <li key={v.id} className="c-satir">
                <span className="c-saat">{v.tarih}</span>
                <span className="t-kesik">{metin(v.sinif, p.hassas, v.baslik, 'Ödeme')}</span>
                {v.tutar !== undefined && (v.sinif === 'is' || p.hassas) ? <strong>{v.tutar}</strong> : null}
                {g.ad === 'Gecikti' ? <DurumRozeti ton="hata" etiket="Gecikti" /> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/** Bitiş anı ve sonrası süresi dolmuş sayılır; yeni zamanlayıcı yok, useSimdi tiki yeter. */
function pushPlaniMetni(bitis: number | null, simdi: number): string {
  if (bitis === null) return 'Bildirim planı yok.';
  if (simdi >= bitis) return `Son bildirim planının süresi doldu (${tarihSaatMetni(bitis)}).`;
  return `Hatırlatma bildirimleri ${tarihSaatMetni(bitis)} tarihine kadar hazır.`;
}

export function Bugun(): ReactElement {
  const a = useAnlik();
  const { git } = useGezinme();
  const simdi = useSimdi();
  const b = a.bugun;
  // Telefonun günü paket gününü geçtiyse takvim son paketin tarihiyle ilişkilendirilir.
  const bayat = b !== null && bugunGunu(b.gun, simdi) !== b.gun;
  const hassas = hassasGorunurMu(a, simdi);
  const etkinlikRozeti = b === null ? new Map<string, 'Şu an' | 'Sıradaki'>() : etkinlikDurumlari(b, simdi);
  const kuyrukta = a.isler.filter((k) => k.durum === 'rolede' || k.durum === 'telefonda').length;
  const siradaki = b?.hatirlatmalar
    .filter((h) => h.eylemler.length > 0)
    .sort((x, y) => x.zaman - y.zaman)[0];
  return (
    <div className="c-ekran">
      {a.pushDurumu === 'gecersiz_uc' ? (
        <button type="button" className="c-serit-dugme" data-ton="uyari" onClick={() => git('ayarlar')}>
          <Ikon ad="zil" /> Bildirimler kesildi — yeniden aç
        </button>
      ) : null}
      <div className="c-buyuk-eylemler">
        <button type="button" className="c-buyuk c-buyuk-is" onClick={() => git('isver')}>
          <Ikon ad="gonder" boyut={24} />
          <span>Mac’e iş ver</span>
        </button>
        <button type="button" className="c-buyuk c-buyuk-soru" onClick={() => git('soru')}>
          <Ikon ad="mesaj" boyut={24} />
          <span>Soru sor</span>
        </button>
      </div>
      {kuyrukta > 0 ? (
        <button type="button" className="c-serit-dugme" onClick={() => git('gorevler')}>
          <Ikon ad="bulut" /> Kuyrukta {kuyrukta} iş — Mac uyanınca planlanır
        </button>
      ) : null}
      {b === null ? (
        <p className="t-bos">Bugün paketi henüz gelmedi. Mac açılınca şifreli olarak gelir.</p>
      ) : (
        <>
          {b.kasa === 'kilitli' ? (
            <Serit ton="uyari" ikon="kilit">
              Kişisel kasa kilitli; hatırlatma planı güncellenmedi.
            </Serit>
          ) : null}
          {(b.onaySayisi > 0 || (a.onaylar?.kartlar.length ?? 0) > 0) && (
            <button type="button" className="c-serit-dugme" data-ton="uyari" onClick={() => git('onaylar')}>
              <Ikon ad="kalkan" /> {Math.max(b.onaySayisi, a.onaylar?.kartlar.length ?? 0)} bekleyen onay
            </button>
          )}
          <Bolum baslik="Sıradaki hatırlatma" ikon="zil">
            {siradaki === undefined ? (
              <p className="t-bos">{b.sayilar.hatirlatma > 0 && !hassas ? `${b.sayilar.hatirlatma} hatırlatma` : 'Bekleyen hatırlatma yok.'}</p>
            ) : (
              <SiradakiHatirlatma h={siradaki} hassas={hassas} />
            )}
          </Bolum>
          <Bolum baslik="Yapılacaklar" ikon="liste" ek={<span className="t-meta">{b.sayilar.yapilacak}</span>}>
            <Yapilacaklar b={b} hassas={hassas} gun={bugunGunu(b.gun, simdi)} simdi={simdi} />
          </Bolum>
          {b.rutinler.length > 0 ? (
            <Bolum baslik="Rutinler" ikon="dongu">
              <ul className="c-liste">
                {b.rutinler.map((r) => (
                  <li key={r.id} className="c-satir">
                    <span className="t-kesik">{hassas && r.ad !== undefined ? r.ad : 'Rutin'}</span>
                    <span className="t-meta">
                      {r.saat ?? ''} {RUTIN_DURUMU[r.durum] ?? r.durum}
                    </span>
                  </li>
                ))}
              </ul>
            </Bolum>
          ) : null}
          <Bolum
            baslik="Takvim"
            ikon="takvim"
            ek={<span className="t-meta">{bayat ? `${gunMetni(b.gun)} · ${b.sayilar.takvim}` : b.sayilar.takvim}</span>}
          >
            {bayat ? (
              <p className="t-meta" role="status">
                Son paket {gunMetni(b.gun)} tarihli; yeni günün verisi bekleniyor.
              </p>
            ) : null}
            {b.takvim.length === 0 ? (
              bayat ? null : <p className="t-bos">Bugün etkinlik yok.</p>
            ) : (
              <ul className="c-liste">
                {b.takvim.map((t) => (
                  <li key={t.id} className="c-satir">
                    <span className="c-saat">{t.tumGun ? 'Tüm gün' : saatMetni(t.baslangic)}</span>
                    <span className="t-kesik">{metin(t.sinif, hassas, t.baslik, 'Etkinlik')}</span>
                    {etkinlikRozeti.has(t.id) ? (
                      <DurumRozeti ton={etkinlikRozeti.get(t.id) === 'Şu an' ? 'surec' : 'durgun'} ikon="takvim" etiket={etkinlikRozeti.get(t.id) ?? ''} />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Bolum>
          <Bolum baslik="Vadeler" ikon="para" ek={<span className="t-meta">{bayat ? `${gunMetni(b.gun)} · ${b.sayilar.vade}` : b.sayilar.vade}</span>}>
            {bayat ? (
              <p className="t-meta" role="status">
                Vadeler {gunMetni(b.gun)} tarihli pakete aittir; yeni günün verisi bekleniyor.
              </p>
            ) : null}
            <Vadeler b={b} hassas={hassas} gun={bugunGunu(b.gun, simdi)} />
          </Bolum>
          <p className="t-meta c-alt-not">
            {pushPlaniMetni(b.pushPlaniBitis, simdi)}{' '}
            Paket: {tarihSaatMetni(b.uretildi)}.
          </p>
        </>
      )}
    </div>
  );
}
