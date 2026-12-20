# Harita: müşteri ve Showcase yazım akışları

Ana akış dosyası `docs/harita/akislar.md` 400 satır sınırında kalsın diye Netleştirme ve fatura akışları buradadır
(bölüm numaraları korunur).

## 9. Netleştirme masası → Showcase changeset

Aday kümeleme tümüyle ağsızdır (`netlestirme.yenile`). Dış yazım yalnız `approval` (`dis_eylem`, `db.canli`) onayı ve `showcaseBagiAl` doğrulamasıyla tek `POST /api/office/v1/ledger/changesets` olarak gider; yerel bağlar makbuzdan sonra tek SQLite işleminde `onayli` yazılır.

```mermaid
sequenceDiagram
  participant U as Netlestirme ekrani
  participant S as NetlestirmeServisi
  participant Y as NetlestirmeYazici
  participant DB as ofis.db
  participant D as DefterYazmaIstemcisi
  participant CRM as Showcase ledger:write
  U->>S: netlestirme.yenile
  S->>S: kumele: repo, Coolify, kesif, klasor, ofis.yaml, musteri_bagi
  S->>DB: adaylariUygula: elenen korunur, kanit degisirse yeniden_acildi
  U->>S: netlestirme.kart ve netlestirme.taslakKaydet revizyon
  S->>DB: netlestirme_karti revizyon + 1, durum taslak
  U->>Y: netlestirme.onizle kume revizyon
  Y->>DB: yansima taze ve v2 mi, yoksa yansima_eski
  Y->>Y: changesetHazirla ve showcaseBagiAl
  Y->>DB: tx: approval db.canli bekliyor, kart onay_bekliyor, hash ve mutation_key
  U->>Y: netlestirme.yaz kume onayId hash revizyon
  Y->>DB: tx: approval izin, kart yaziliyor ve bekleyen_makbuz 1
  Y->>D: changeset POST api/office/v1/ledger/changesets
  D->>CRM: istek
  alt basarili makbuz 201 ya da 200
    CRM-->>D: makbuz customer.id ve services
    Y->>DB: tx: musteri_bagi onayli, kart ve adaylar yazildi, bekleyen_makbuz 0
    Y->>S: musteri.esitle tetiklenir, olay netlestirme.guncellendi
  else 409 revision, slug ya da identifier cakismasi
    Y->>DB: kart taslak, onizleme kapanir, hata kartta
  else belirsiz: ag hatasi ya da 5xx
    Y->>DB: kart yaziliyor ve bekleyen_makbuz 1 kalir
    Note over U,Y: yalniz netlestirme.makbuzAl ayni mutation_key ve govdeyle yineler
  else kesin 4xx ret
    Y->>DB: kart hata, onizleme kapanir
  end
```

Kaynak: `packages/host/src/netlestirme/rpc.ts` `netlestirmeMetotlariKaydet`; `packages/host/src/netlestirme/servis.ts` `NetlestirmeServisi`; `packages/host/src/netlestirme/yazim.ts` `NetlestirmeYazici`; `packages/host/src/netlestirme/onizleme.ts` `changesetHazirla`; `packages/host/src/netlestirme/kumele.ts` `kumele`; `packages/host/src/netlestirme/depo.ts` `NetlestirmeDepo`; `packages/host/src/showcase/defterYazma.ts` `DefterYazmaIstemcisi.changeset`; `packages/host/src/baslat/netlestirme.ts` `netlestirmeKur`.

## 10. Fatura: alacak → taslak → kesildi (Onay kutusu)

```mermaid
sequenceDiagram
  participant SC as Showcase
  participant MS as H/musteri/servis.ts
  participant FS as H/fatura/servis.ts
  participant OK as Onay kutusu (H/oneri/uygula.ts)
  MS->>SC: GET /api/office/v1/ledger (kesit v4)
  MS->>FS: esitlemeSonrasi → tara()
  FS->>FS: faturaPlani: fatura_taslagi (alacak başına), fatura_kesim (taslak fatura başına)
  OK->>FS: oneri.onizle girdi showcase_fatura_taslak → faturaOnizle (alacaklar + revizyonlar)
  OK->>SC: POST /api/office/v1/ledger/invoices (onay + hash)
  MS->>SC: eşitle → taslak fatura yansır → fatura_kesim kartı
  OK->>SC: POST /api/office/v1/ledger/invoices/{id}/issue (elle numara, tarih, ETTN, KDV)
  MS->>SC: eşitle → kuyrukta tamam ya da kesildi_odenmedi
```
Yarış korumaları: yazımdan sonra `MusteriServisi.esitleTaze` süren GET'i bekleyip yeniden çeker; uygulanmış kart, makbuzdaki kayıt revizyonları yansımada görülmeden yeniden açılmaz (`H/fatura/depo.ts`); elle açılan kartın kaydı başarılı eylemle tüketilir; güncel kesit sürümü 4'ten küçükse karar bekleyen fatura kartları kapanır (eşik `≥ 4`; bakım kartlarında `≥ 3`, v5 ve sonrası açık kalır); sunucu `revision_conflict` döndürürse eşitleme tetiklenir (`H/oneri/uygula.ts`).

Dosyalar: plan `H/fatura/plan.ts`, kuyruk `H/fatura/kuyruk.ts`, önizleme `H/fatura/onizleme.ts`, istek `H/oneri/istekler.ts`, istemci `H/showcase/defterYazma.ts`, kablolama `H/baslat/fatura.ts` (`m5Kur`). "Fatura gerekmez" `POST /api/office/v1/ledger/payments/{id}/invoice-exempt` ile aynı onay zincirinden geçer. GİB/e-Arşiv entegrasyonu yok.

Fatura varsayılanı (göç 024, `fatura.ayar*`): ayar satırı yoksa `gerekmez`. Belgesiz, Showcase'te muaf olmayan ve
"fatura gerekli" işareti taşımayan alacak `fatura_gerekmez` sınıfına düşer (`varsayilanMuaf`), kart açmaz. İşaret elle
(`fatura.gerekli`, `odeme_yerel`) ya da faturalı ek iş kararından (`odeme.teklif_id` → `teklif.fiyat_ref` →
`fiyat_karari.faturali`) gelir; kuyruktan elle kart açmak işareti koyar. Varsayılanla muaf ödenmiş alacaklar tek
`fatura_toplu_muaf` kartında toplanır (`H/fatura/topluPlan.ts`, kimliğe göre ilk 50, anahtar küme özeti); onayda
`H/oneri/topluGonder.ts` alacakları sıralı tek tek `invoice-exempt` ile yazar (anahtar `<kart anahtarı>:<sıra>`,
kesin ret kalemi atlanır, belirsizde `makbuzAl` kaldığı yerden sürer). Her yeni kalemden önce uygunluk yeniden
bakılır (arada "gerekli" işaretlenen `atlandi`); onay özeti kalem kümesini ve beklenen revizyonları içerir (yeni küme
yeni anahtar). Makbuz bekleyen kartın alacakları yeni karta girmez; kart bitince `topluOzet` (yazılan/atlanan) döner.
Kalanlar yeni anahtarlı karta düşer. Müşteri sayacı (`kesilmemisFaturaAdedi`) aynı kararı `H/fatura/isaret.ts`'ten
okur; "gerekli" geri alınınca elle açılan taslak kartı kapanır.

## 11. Ek iş fiyatı: İş Kabul ek iş modu → kart → P1 → taksit (Onay kutusu)

Model yalnız kalem kodu, adet ve karmaşıklık önerir; kimlik ve tutar maskesi (`H/kimlik/maske.ts`) ve sızıntı kapısı
geçmeden çağrı yapılmaz, modelden gelen saat/fiyat/efor alanı atılır. Fiyat yalnız etkin katalogdan; katalog yoksa
`kalibrasyon_gerekli`. Showcase yazımı kartın tek tık onayıyla.

```mermaid
sequenceDiagram
  participant U as Is Kabul ek is modu
  participant E as H/ekis/servis.ts
  participant M as Claude (aracsiz)
  participant F as H/fiyat/servis.ts
  participant OK as Onay kutusu (H/oneri/uygula.ts)
  participant SC as Showcase ledger:write
  U->>E: ekIs.kapsam musteriId metin
  E->>E: sozlukKur, kimlikMaskele, sizintiVarMi
  E->>M: KapsamCikarimi (kalem kodu + tanim, fiyat yok)
  M-->>E: kalemler, sorular (fazla alan atilir)
  E-->>U: geriCevir + bakim isareti + sablon soru
  U->>E: ekIs.kartAc kalemler ustTeklifId acil
  E->>E: bakimdanAyir (rozet tamam + katalog bakimKapsami)
  E->>F: hesapla (etkin katalog, emsaller)
  E->>OK: fiyat_karari oneri + ek_is_fiyati karti (ekis:ref)
  OK->>OK: oneri.onizle girdi showcase_ek_is_teklifi (etiket kurali)
  OK->>OK: oneri.uygula onayId + hash (tek tik onay)
  OK->>SC: POST /api/office/v1/ledger/proposals (pricing_ref = ref)
  OK->>F: makbuz: karar teklif_yazildi
  SC-->>OK: esitle: teklif kabul, bagli odeme yok
  OK->>OK: teklif_taksidi karti (taksit:teklifId)
  OK->>SC: POST /api/office/v1/ledger/proposals/{id}/installments
```

Aylık tarama (`H/ekis/kartlar.ts`): eşitleme sonrası `FiyatServisi.aylikTik` taslak verirse öneri sürümü yazılır ve
`katalog_guncelleme` kartı açılır; etkinleşme yalnız kartın yerel `plan` onayıyla, ret etkin katalogu değiştirmez.
Dosyalar: önizleme `H/ekis/onizleme.ts`, durum geçişleri `H/ekis/yazim.ts`, istek `H/oneri/istekler.ts`, istemci
`H/showcase/defterYazma.ts` (`teklifTaslak`, `teklifTaksit`), kablolama `H/baslat/fiyat.ts`, `H/baslat/ekis.ts`,
`H/baslat/intake.ts` `ekIsCikarimKur`.

Taksit kartı bayrakla kapalı (`TAKSIT_KARTI_ACIK = false`, `C/fiyat.ts`): tarama yeni kart açmaz, bekleyeni kapatır;
önizleme ve yazım kodu durur. Ek iş kartı onayında "faturalı iş" işareti `fiyat_karari.faturali` olur (KDV oranı
katalogdan yalnız gösterim). Kalibrasyonda senaryo isteğe bağlı; asgari ek iş bedeli `null` olabilir (taban yok).

Yeni site işi (`siteIsi.kartAc`, `H/ekis/siteServis.ts`): müşteri isteğe bağlı, backend `var/yok`, kalemler isteğe
bağlı → `H/fiyat/siteMotor.ts` kalibrasyondaki panelsiz/panelli bant içinde öneri (kalemsizde bant ortası; eforla
taban/tavan; yuvarlama sonra kırpma) → yerel `site_fiyat_karari` + `site_fiyati` kartı (`site:<ref>`). Kart onayı
(`site_fiyat_onayi`: tutar zorunlu, faturalı işareti) yalnız yerel kararı `onaylandi` yapar; Showcase'e istek gitmez,
v5 kesiti gerekmez. Ana teklif Showcase admin'den elle açılır.

Bakım tarifesi (`H/bakim/plan.ts`): T-45 fiyat ve yenileme kartında öneri sırası dönem kararı → önceki yıl alacağı →
katalog `bakimTarifesi` (backend biliniyor ve tarife satırla aynı para biriminde; kaynak `tarife`) → satır tutarı.
Backend `H/musteri/yerelDepo.ts`'ten (elle → onaylı panel bağı → bilinmiyor); tarife başka para birimindeyse kart
`showcase_bakim_duzelt` ile satırın para birimini (onaylı) değiştirmeyi sunar. Ödeyecek etiketi olan hizmet
`musteri_oder` adımı alır; `musteri.yerelKaydet` ve katalog onayı bakım taramasını aynı gün zorlar.

## 12. Site kartı → Showcase ana teklif ve USD bakım → TL tahsilat (kesit v6)

Her iki yol kesit ≥ 6 ister; v5 kesitte `yansima_eski` (host mesajı ekranda; site kartında "Yalnız yerel onay" ikinci düğme,
tahsilatta "Dolar olarak alındı"). Kur ağı `H/ag/kesifKapisi.ts` üzerinden.

- **Ana teklif:** `showcase_ana_teklif` girdisi (`C/fiyat.ts`; `musteriId` yalnız müşterisiz kartta) → `H/ekis/onizleme.ts`
  `siteFiyatOnizle` → onayda `H/ekis/yazim.ts` karar `onaylandi` → `H/oneri/istekler.ts` `ana_teklif` (`kind: 'ana'`,
  `pricing_ref` `sk-`) → `teklifTaslak` POST → makbuzda `H/fiyat/siteDepo.ts` `teklifBagla`: karar `teklif_yazildi` +
  `teklif_id`; müşterisiz kart ve karar seçilen müşteriye ancak burada bağlanır (kesin ret seçimi kilitlemez, yerel onay
  açık kalır). Eşitlemede (`H/ekis/kartlar.ts`) makbuzu kayıp teklif `pricing_ref` ile bağlanır (bedel Showcase'e hizalanır,
  açık kart kapanır); `kabul` aynı koşulda, `red` her durumda `musteri_sonucu` olur. UI: `onay/SiteKartFormu.tsx`.
- **TL tahsilat:** bakım kartlarına `kur` (`H/bakim/plan.ts`, `H/kur/servis.ts` `gecerli`: ödeme gününden önceki son
  TCMB bülteni ya da o günün elle kuru). `oneri.onizle` önce `H/baslat/oneri.ts` `kurKancalari` ile `kur.hazirla` bekler
  (ödeme günü bugünü geçmezse; yeni bülten bakım kartlarını yeniden kurar), arada çekilemeyen bülten varsa kur elle istenir;
  `H/bakim/onizleme.ts` `showcase_odendi` + `tahsilat`: karşılık ≥ %99 `tam`, altı `kismi` (faturalıda ret), > %105 ret.
  Gövde `settlement` → Showcase `paid` (makbuz tekrarı da v6 ister); kesit → `odeme_yansima.tahsil_*` (göç 025) →
  `musteri.detay` ödeme satırı `tahsilat` (`H/musteri/gorunum.ts`) → `musteriler/OdemeTablosu.tsx`. Vadeler yalnız açık
  alacak gösterir. Önceki dönemin döviz alacağında ihlal kartı "Ödendi" sunmaz (TL yalnız tahsilat kartında).
- **Günlük çekim:** `H/baslat/bakim.ts` bakım tikinin peşinden `KurServisi.gunluk`; TRY'den başka bakım yoksa ağ çağrısı yok.
  Finans → Kurlar `kur.liste` okur.

## 13. Eksikler: yansıma → düzeltme kartı → Showcase changeset

Okuma ağsızdır: müşteri yansıması → `musteri.eksikler` (`H/eksik/hesap.ts` her çağrıda eksik alanları canlı türetir; kayıt
modunda `gizli`). Düzeltme müşteri başına tek karttır: UI (`musteriler/eksikler/Eksikler.tsx`) → `musteri.eksikKartAc`
(`H/eksik/kartAc.ts`, kart türü `kayit_duzeltme`, eylem `showcase_kayit_duzeltme`; aynı müşterinin bekleyen kartı
geçersizlenir, dedupe öneki `eksik:`) → Onay kutusu (`onay/KayitKartGovdesi.tsx`) → `oneri.onizle` `H/eksik/onizleme.ts`
`kayitOnizle` (güncel yansımadan yalnız değişen alanlar; sahiplik, açık alacak, arşiv, alan adı tekilliği denetimi) →
`approval` onayı → `H/oneri/istekler.ts` `kayit_changeset` → tek atomik `POST /api/office/v1/ledger/changesets`
(ilişki + hizmet güncellemeleri + yeni hizmetler; bir satır reddedilirse tümü reddedilir, kart `hata`, öğe Eksikler'de kalır).
Revizyon hedefleri müşteri ve her güncellenen hizmettir; eşitleme sonrası eksikler yeniden türetilir.

- **Salt-okunur:** pasif hizmetin açık ödemesi (`pasif_acik_odeme`; Showcase panelinden elle silinir), tutarı boş ödeme ve
  teklif toplamı/geçerliliği Ofis'ten yazılamaz; yalnız listelenir. Defterde ödeme/teklif düzenleme ucu yok.
- **Yeni hizmet:** türler `alan_adi`, `sunucu`, `mail`; yalnız `alan_adi` için tanımlayıcı zorunlu ve tekil. Yeni müşteri
  en az bir hizmetle açılır.

## 14. Finans çalışanı: görev → `ofis-finans` → kart → önizle → uygula

Çalışan ofis.yaml'da `mcpProfili: finans` (yalnız Claude). Görev `gorev.olustur` → `orkestrasyon/servis.ts` (hassasiyet
zorla `ozel`) → `adapters/claude/profil.ts` finans dalı (`tools: ['AskUserQuestion']`, `settingSources: []`, yalnız
`ofis-finans`) → `claudeAdaptor.ts` `#kosuMcp` → `H/baslat/finansCalisani.ts` çözücü → `H/finansCalisani/index.ts`
`finansMcpKur` (SDK MCP). Her yazım aracı (`yazimAraclari.ts`) mevcut kart hattından gider:
`musteri.eksikIslemAc` (`H/eksik/islemKartAc.ts`) kart açar → `OneriUygulayici.onizle` (`H/eksik/tahsilatOnizleme.ts` yeni
türler için) → approval satırına run/görev damgası (`finansCalisani/yazim.ts`) → `OneriUygulayici.uygula` → Showcase.

- **Proje tahsilatı zinciri** (`finansCalisani/zincir.ts`): ana teklif (yoksa `SiteIsiServisi` site kararı +
  `showcase_ana_teklif`) → `teklif_duzeltme` ile kabul → `proje_taksidi` → her ödenen taksit için `odeme_odendi` →
  faturasızsa "fatura gerekmez". İşlem kaydı `env_snapshot` `finans_zincir` (teklif, site kararı, taksit anahtarı → ödeme)
  ile yeniden çağrı kaldığı yerden sürer; müşteri başına tek zincir; yalnız TRY teklif; `bekleyen_makbuz`'ta durur.
- **Tarih:** `tarih.ts` `tahsilat_tarihi_oner` (alan adı hizmetinin ilk dönem başlangıcı, yoksa ilk commit + 14 gün).
- **Doğrudan yazım** (`FINANS_DOGRUDAN_YAZIM = true`) yalnız UI `gorev.olustur` kökenli görevde (`env_snapshot`
  `gorev_kokeni`), `tam` erişimde ve hedef kaydın müşterisi o koşuda `musteri_detay` ile okunmuşsa; rutin/zincir/GM/not
  görevi yalnız kart açar (istenen eylem kanıt özetine yazılır). Salt okunur koşu yalnız okuma araçlarını alır. Etkin
  Showcase hedefi yansımanınkinden farklıysa sunucu kurulmaz. Koşu başına en çok `KOSU_YAZIM_TAVANI` = 40 yazım.
- **Silme/toplu:** `odeme_sil` ve `fatura_toplu_gerekmez` araçları `kalkan/karar.ts` ile `silme.kalici` onay kartına düşer
  (özet: alacak + sebep; toplu kart `oneriId` + `kalemOzeti`). Diğer `ofis-finans` araçları yalnız SDK kaynaklı olunca
  muaf (`finansCalisani/kanca.ts` kancaya kaynağı ekler). Toplu kalemler `toplu.ts` ile tek tek kuyruktan yazılır.
- **Hız:** `finansCalisani/hiz.ts` yazımlar arası ≥ 3,5 sn; `crm_hiz_siniri` ya da 429'da 60 sn bekle, 3 deneme.
