---
name: harita
description: "ai-ofis'te bir dosya, tablo, RPC, ekran ya da akış ararken ve bunları ekleyip taşırken kullan: önce docs/harita/README.md, sonra dar arama; değişiklikte ilgili harita dosyasını güncelle."
---

# Harita skill'i

Repoyu taramadan doğru dosyayı bulmak ve haritayı güncel tutmak için.

## Arama adımları

1. `docs/harita/README.md` "Soru → dosya" tablosunu oku; sorunun satırı hangi harita dosyasını gösteriyorsa onu aç.
2. İlgili harita dosyasında (`host.md`, `rpc.md`, `veri-*.md`, `masaustu.md`, `cep.md`, `akislar.md`,
   `durumlar.md`, `paketler.md`, dosya dosya: `host-dosyalar.md`, `masaustu-dosyalar.md`) yalnız ilgili bölüme in; dosyanın tamamını okuma.
3. Haritada yoksa dar arama: `rg -n "<sembol>" packages apps --type ts`. Bulduğunu aynı değişiklikte
   ilgili harita dosyasına ekle.
4. Kavram/güvenlik gerekçesi için `docs/YAPAY-ZEKA-REHBERI.md`; yol ve şema için rehbere değil haritaya güven.

## Değişiklik → güncellenecek harita dosyası

| Değişiklik | Dosya |
|---|---|
| ofis.db tablosu, kolon, göç, indeks | `docs/harita/veri-ofis-db.md` |
| Kasa (kisisel.db) tablosu, şifreli alan; ofis.yaml anahtarı; Keychain adı | `docs/harita/veri-kisisel.md` |
| RPC ekleme/taşıma/silme, olay yayıncısı | `docs/harita/rpc.md` |
| Masaüstü ekranı, main/preload kanalı, CSS dosyası | `docs/harita/masaustu.md` |
| Cep (PWA) ekranı ya da çekirdek modülü | `docs/harita/cep.md` |
| Durum enum'u (görev, koşu, kart vb. değer ekleme/çıkarma) | `docs/harita/durumlar.md` |
| Akış adımı (görev, onay bandı, rutin, bildirim, senkron) | `docs/harita/akislar.md` |
| Host dizini ya da modülü ekleme/taşıma | `docs/harita/host.md` |
| Yeni kaynak dosya (host / masaüstü / Cep; 1 satır) | `docs/harita/host-dosyalar.md` / `docs/harita/masaustu-dosyalar.md` / `docs/harita/cep.md` |
| Ortam değişkeni; paket (contracts, role, sahne-model, yerlesim) | `docs/harita/paketler.md` |

Yeni dizin, tablo ya da ekran ekleyen iş harita dosyasını **aynı değişiklikte** günceller.

## Tazelik

- Test: `packages/host/test/harita/tazelik.test.ts` (dizin, tablo, ekran, yol varlığını denetler);
  harita eskirse kırmızı olur. Tek başına: `pnpm --filter @ofis/host test -- harita`.
- Diyagram: `packages/host/test/harita/diyagram.test.ts` Mermaid bloklarının yapısını denetler (ER oku, ayraç, `end`); etiketlerde `;` ve `#` kullanma.
- Kapsam: `pnpm harita:kapsam` haritada geçmeyen kaynak dosyalarını bütün paketlerde (host, desktop, cep, contracts, role, mobil-protokol, sahne-model, yerlesim, sahte-cli, ofis-mac) listeler; her alanda eşik 0, tazelik testi kırmızı olur.
- Test kırıldıysa hatanın gösterdiği harita dosyasını düzelt; testi susturma.

## Codex / agy brief'ine gömülecek blok

Bu skill'i bu araçlar kendiliğinden okumaz; brief'e şunu yapıştır:

```text
Kod haritası: önce docs/harita/README.md "Soru -> dosya"
tablosunu oku, sonra yalniz ilgili harita dosyasinin ilgili bolumunu; haritada yoksa dar `rg -n` kullan.
Repoyu toptan tarama.
Degisiklikte haritayi AYNI degisiklikte guncelle: tablo/goc -> veri-ofis-db.md; kasa/yaml/keychain ->
veri-kisisel.md; RPC -> rpc.md; ekran -> masaustu.md veya cep.md; durum enum -> durumlar.md;
akis -> akislar.md; host dizini -> host.md; ortam degiskeni/paket -> paketler.md.
Bitirmeden: pnpm --filter @ofis/host test -- harita (tazelik) yesil olmali. Kok kapilari lead calistirir.
```
