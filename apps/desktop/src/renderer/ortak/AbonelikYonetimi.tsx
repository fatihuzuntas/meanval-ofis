// Ortak fatura / abonelik yazım bileşenleri (v4 §27.2, §28.1; d8 KisiselAbonelikler.tsx:195):
// Hem Kişisel hem Vadeler sekmesinden iş ve kişisel kurum abonelikleri eklenebilir, Showcase ile bağlanabilir.
import { useId, useState, type FormEvent } from 'react';
import {
  AbonelikBaglaParamsSemasi, AbonelikKaydetParamsSemasi, AbonelikYazimSonucuSemasi, VadeListeSonucuSemasi,
  type AbonelikBaglaParams, type AbonelikKaydetParams, type VadeKalemi,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../durum/baglam.js';
import { hataMetni } from '../durum/istemci.js';
import { abonelikKapaliOgren, useAbonelikKapali } from './abonelikBolumu.js';
import { kurusaCevir, tarihMetni } from './bicim.js';
import type { KurumBilgisi } from './kurumlar.js';

const TURLER: readonly { id: AbonelikKaydetParams['tur']; ad: string }[] = [
  { id: 'ev', ad: 'Ev' },
  { id: 'yazilim', ad: 'Yazılım' },
  { id: 'domain', ad: 'Alan adı' },
  { id: 'sunucu', ad: 'Sunucu' },
  { id: 'diger', ad: 'Diğer' },
];
const DONGULER: readonly { id: AbonelikKaydetParams['dongu']; ad: string }[] = [
  { id: 'aylik', ad: 'Aylık' },
  { id: 'yillik', ad: 'Yıllık' },
  { id: 'tek', ad: 'Tek seferlik' },
];
const PARA_BIRIMLERI = ['TRY', 'USD', 'EUR'] as const;
const SHOWCASE_KAYNAKLARI: readonly { id: AbonelikBaglaParams['kaynak']; ad: string }[] = [
  { id: 'customer_service', ad: 'Müşteri hizmeti' },
  { id: 'project_domain', ad: 'Proje alan adı' },
  { id: 'payment', ad: 'Taksit / ödeme' },
];

interface FaturaFormu {
  kurum: string;
  etiket: string;
  tur: AbonelikKaydetParams['tur'];
  dongu: AbonelikKaydetParams['dongu'];
  vade: string;
  tutar: string;
  paraBirimi: (typeof PARA_BIRIMLERI)[number];
  saglayici: string;
  fqdn: string;
  otomatikOdeme: boolean;
}

function bosForm(kurum: string): FaturaFormu {
  return {
    kurum,
    etiket: '',
    tur: kurum === 'kisisel' ? 'ev' : 'sunucu',
    dongu: 'aylik',
    vade: '',
    tutar: '',
    paraBirimi: 'TRY',
    saglayici: '',
    fqdn: '',
    otomatikOdeme: false,
  };
}

export function AbonelikBaglamaKarti({
  fatura,
  kapat,
  baglandi,
}: {
  fatura: VadeKalemi;
  kapat(): void;
  baglandi(mesaj: string): void;
}) {
  const { istemci } = useOfis();
  const adaylar = useVeri(
    () => istemci.cagir('vade.liste', { kurum: 'meanval' }, VadeListeSonucuSemasi),
    `abonelik-bag-${fatura.kaynakId}`,
  );
  const [kaynak, setKaynak] = useState<AbonelikBaglaParams['kaynak']>('customer_service');
  const [kaynakId, setKaynakId] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const kaynakAlani = useId();
  const hedefAlani = useId();
  const secenekler = (adaylar.veri?.kalemler ?? []).filter((k) => k.kaynak === kaynak);
  const temizId = kaynakId.trim();

  async function gonder(iliski: AbonelikBaglaParams['iliski'], onay: AbonelikBaglaParams['onay']) {
    if (mesgul) return;
    const p = AbonelikBaglaParamsSemasi.safeParse({
      id: fatura.kaynakId, kaynak, kaynakId: temizId, iliski, onay,
    });
    if (!p.success) {
      setHata('Geçerli bir Showcase kaydı ve bağ türü seç.');
      return;
    }
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('abonelik.bagla', p.data, AbonelikYazimSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      if (s.kod === 'abonelik_kapali') abonelikKapaliOgren(istemci);
      setHata(hataMetni(s));
      return;
    }
    const metin = onay === 'ret'
      ? 'Showcase bağı reddedildi.'
      : iliski === 'ayni'
        ? 'Fatura Showcase kaydıyla aynı olarak bağlandı.'
        : 'Fatura Showcase kaydıyla ilişkili olarak bağlandı.';
    baglandi(metin);
  }

  return (
    <div className="kart" role="region" aria-label={`Showcase bağı · ${fatura.etiket ?? fatura.kaynakId}`}>
      <h3>Showcase bağı · {fatura.etiket ?? fatura.tur}</h3>
      <div className="composer-satir">
        <label htmlFor={kaynakAlani}>Showcase türü:</label>
        <select
          id={kaynakAlani}
          name="kaynak"
          value={kaynak}
          onChange={(e) => { setKaynak(e.target.value as AbonelikBaglaParams['kaynak']); setKaynakId(''); setHata(null); }}
        >
          {SHOWCASE_KAYNAKLARI.map((k) => <option key={k.id} value={k.id}>{k.ad}</option>)}
        </select>
        <label htmlFor={hedefAlani}>Showcase kaydı:</label>
        {secenekler.length > 0 ? (
          <select id={hedefAlani} name="kaynakId" value={kaynakId} onChange={(e) => { setKaynakId(e.target.value); setHata(null); }}>
            <option value="">Kayıt seç</option>
            {secenekler.map((s) => (
              <option key={s.kaynakId} value={s.kaynakId}>
                {s.etiket ?? s.alanAdi ?? s.kaynakId}{s.vade !== null ? ` · ${tarihMetni(s.vade)}` : ''}
              </option>
            ))}
          </select>
        ) : (
          <input
            id={hedefAlani}
            name="kaynakId"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={kaynakId}
            onChange={(e) => { setKaynakId(e.target.value); setHata(null); }}
          />
        )}
      </div>
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      <div className="satir-dugmeler">
        <button type="button" disabled={mesgul || temizId === '' || kaynak === 'payment'} onClick={() => void gonder('ayni', 'onayli')}>
          Aynı (Showcase esas)
        </button>
        <button type="button" className="ikincil" disabled={mesgul || temizId === ''} onClick={() => void gonder('iliskili', 'onayli')}>
          İlişkili
        </button>
        <button type="button" className="ikincil" disabled={mesgul || temizId === ''} onClick={() => void gonder('iliskili', 'ret')}>
          Bağı reddet
        </button>
        <button type="button" className="ikincil" disabled={mesgul} onClick={kapat}>Vazgeç</button>
      </div>
    </div>
  );
}

export function AbonelikEkleFormu({
  kurumlar,
  varsayilanKurum,
  kaydedildi,
}: {
  kurumlar: readonly KurumBilgisi[];
  varsayilanKurum: string;
  kaydedildi(mesaj: string): void;
}) {
  const { istemci, olaylar } = useOfis();
  const [f, setF] = useState<FaturaFormu>(() => bosForm(varsayilanKurum));
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [hataliAlan, setHataliAlan] = useState<'tutar' | 'genel' | null>(null);
  // Host `abonelik_kapali` dönerse form açıklamaya döner (canlı tur 3; kasa kilidiyle karışmaz) ve bağlantı
  // boyunca hatırlanır (canlı 5 bulgu 7).
  const bolumKapali = useAbonelikKapali(istemci, olaylar);

  const formBaslik = useId();
  const hataId = useId();
  const kurumId = useId();
  const etiketId = useId();
  const turId = useId();
  const donguId = useId();
  const vadeId = useId();
  const tutarId = useId();
  const paraId = useId();
  const saglayiciId = useId();
  const fqdnId = useId();
  const otoId = useId();

  const kurumSecenekleri = kurumlar.some((k) => k.id === varsayilanKurum)
    ? kurumlar
    : [...kurumlar, { id: varsayilanKurum, ad: varsayilanKurum, renk: '#8a8f98' }];

  function guncelle(parca: Partial<FaturaFormu>) {
    setF((onceki) => ({ ...onceki, ...parca }));
    if (hata !== null) {
      setHata(null);
      setHataliAlan(null);
    }
  }

  async function kaydet(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (mesgul) return;
    const tutarMetni = f.tutar.trim();
    const tutarKurus = tutarMetni === '' ? null : kurusaCevir(tutarMetni);
    if (tutarMetni !== '' && tutarKurus === null) {
      setHata('Tutar geçersiz.');
      setHataliAlan('tutar');
      return;
    }
    const girdi = AbonelikKaydetParamsSemasi.safeParse({
      kurum: f.kurum,
      etiket: f.etiket.trim(),
      tur: f.tur,
      dongu: f.dongu,
      vade: f.vade,
      tutarKurus,
      paraBirimi: f.paraBirimi,
      saglayici: f.saglayici.trim() === '' ? null : f.saglayici.trim(),
      fqdn: f.fqdn.trim() === '' ? null : f.fqdn.trim(),
      otomatikOdeme: f.otomatikOdeme,
      etkin: true,
    });
    if (!girdi.success) {
      setHata('Kurum, etiket ve vade tarihini (YYYY-AA-GG) kontrol et.');
      setHataliAlan('genel');
      return;
    }
    setMesgul(true);
    setHata(null);
    setHataliAlan(null);
    const s = await istemci.cagir('abonelik.kaydet', girdi.data, AbonelikYazimSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) {
      if (s.kod === 'abonelik_kapali') {
        abonelikKapaliOgren(istemci);
        return;
      }
      setHata(hataMetni(s));
      setHataliAlan('genel');
      return;
    }
    setF(bosForm(varsayilanKurum));
    kaydedildi('Fatura kaydedildi.');
  }

  if (bolumKapali) {
    return (
      <section className="kart" aria-labelledby={formBaslik}>
        <h3 id={formBaslik}>Fatura / abonelik ekle</h3>
        <p role="status" className="ipucu">
          Abonelik bölümü kapalı (ofis.yaml). Fatura eklemek için yapılandırmada abonelik bölümünü aç.
        </p>
      </section>
    );
  }

  return (
    <form className="kart" aria-labelledby={formBaslik} onSubmit={(e) => void kaydet(e)}>
      <h3 id={formBaslik}>Fatura / abonelik ekle</h3>
      {hata !== null && <p id={hataId} role="alert" className="hata">{hata}</p>}
      <div className="composer-satir">
        <label htmlFor={kurumId}>Kurum:</label>
        <select id={kurumId} name="kurum" value={f.kurum} onChange={(e) => guncelle({ kurum: e.target.value })}>
          {kurumSecenekleri.map((k) => <option key={k.id} value={k.id}>{k.ad}</option>)}
        </select>
        <label htmlFor={etiketId}>Etiket:</label>
        <input
          id={etiketId}
          name="etiket"
          required
          maxLength={300}
          aria-invalid={hataliAlan === 'genel' ? true : undefined}
          aria-describedby={hataliAlan === 'genel' ? hataId : undefined}
          value={f.etiket}
          onChange={(e) => guncelle({ etiket: e.target.value })}
        />
        <label htmlFor={turId}>Tür:</label>
        <select id={turId} name="tur" value={f.tur} onChange={(e) => guncelle({ tur: e.target.value as FaturaFormu['tur'] })}>
          {TURLER.map((t) => <option key={t.id} value={t.id}>{t.ad}</option>)}
        </select>
        <label htmlFor={donguId}>Döngü:</label>
        <select id={donguId} name="dongu" value={f.dongu} onChange={(e) => guncelle({ dongu: e.target.value as FaturaFormu['dongu'] })}>
          {DONGULER.map((d) => <option key={d.id} value={d.id}>{d.ad}</option>)}
        </select>
        <label htmlFor={vadeId}>Vade:</label>
        <input
          id={vadeId}
          name="vade"
          type="date"
          required
          aria-invalid={hataliAlan === 'genel' ? true : undefined}
          aria-describedby={hataliAlan === 'genel' ? hataId : undefined}
          value={f.vade}
          onChange={(e) => guncelle({ vade: e.target.value })}
        />
      </div>
      <div className="composer-satir">
        <label htmlFor={tutarId}>Tutar:</label>
        <input
          id={tutarId}
          name="tutar"
          inputMode="decimal"
          aria-invalid={hataliAlan === 'tutar' ? true : undefined}
          aria-describedby={hataliAlan === 'tutar' ? hataId : undefined}
          value={f.tutar}
          onChange={(e) => guncelle({ tutar: e.target.value })}
        />
        <label htmlFor={paraId}>Para birimi:</label>
        <select id={paraId} name="paraBirimi" value={f.paraBirimi} onChange={(e) => guncelle({ paraBirimi: e.target.value as FaturaFormu['paraBirimi'] })}>
          {PARA_BIRIMLERI.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <label htmlFor={saglayiciId}>Sağlayıcı:</label>
        <input id={saglayiciId} name="saglayici" maxLength={200} value={f.saglayici} onChange={(e) => guncelle({ saglayici: e.target.value })} />
        <label htmlFor={fqdnId}>Alan adı:</label>
        <input
          id={fqdnId}
          name="fqdn"
          maxLength={254}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          value={f.fqdn}
          onChange={(e) => guncelle({ fqdn: e.target.value })}
        />
      </div>
      <div className="satir-dugmeler">
        <input id={otoId} name="otomatikOdeme" type="checkbox" checked={f.otomatikOdeme} onChange={(e) => guncelle({ otomatikOdeme: e.target.checked })} />
        <label htmlFor={otoId}>Otomatik ödeme</label>
        <button type="submit" disabled={mesgul}>Fatura kaydet</button>
      </div>
    </form>
  );
}
