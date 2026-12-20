# Kod haritası — buradan başla

Son doğrulama: 27 Kas 2026 · bu alanı değiştiren iş bu dosyayı günceller. Amaç: repoyu taramadan doğru dosyayı açmak (token tasarrufu). Harita eskirse
`packages/host/test/harita/tazelik.test.ts` kırmızı olur: dizin, tablo, ekran ekleyen ya da yol taşıyan iş ilgili harita dosyasını aynı değişiklikte günceller.

## Genel mimari

```mermaid
flowchart LR
  subgraph Mac["Mac: Electron uygulaması"]
    R["renderer: React + R3F sahne"]
    P["preload: window.ofis"]
    M["main: ince köprü, hostVekili"]
  end
  subgraph Host["detached sistem Node 24 host"]
    H["packages/host: hostBaslat"]
  end
  subgraph Sag["Sağlayıcılar"]
    CL["Claude SDK ve CLI"]
    CX["Codex CLI"]
    AG["agy CLI"]
  end
  subgraph Veri["Yerel veri"]
    Y["ofis.yaml"]
    K["Keychain"]
    O["ofis.db"]
    KD["kisisel.db"]
    EM["ofis-mac: EventKit"]
  end
  subgraph Dis["Dış servisler"]
    CO["Coolify"]
    GH["GitHub"]
    GO["Google"]
    SH["Showcase"]
  end
  subgraph Tel["Telefon ve bulut"]
    CEP["Cep PWA: IndexedDB"]
    RO["röle: role.db, soru.db"]
  end
  R -->|"window.ofis: contextBridge"| P
  P -->|"ipcRenderer: 13 IPC kanalı"| M
  M -->|"0600 Unix soketi"| H
  H --> CL & CX & AG
  H --> Y & K & O & KD & EM
  H --> CO & GH & GO & SH
  H <-->|"RoleBaglantisi, şifreli zarf"| RO
  RO <-->|"WS ve HTTP"| CEP
```

Kaynak: `apps/desktop/src/main/hostVekili.ts` (soket), `packages/host/src/main.ts` `hostBaslat`, `packages/host/src/mobil/baglanti.ts` `RoleBaglantisi`, `packages/role/src/sunucu.ts`, `packages/host/src/yollar.ts` (veri yolları). Ayrıntı: `host.md` (host), `masaustu.md` (renderer/main), `paketler.md` (röle, Cep).

## Soru → dosya

| Arıyorsun | Aç |
|---|---|
| Bir host modülü ne yapar, giriş dosyası, testi nerede | `docs/harita/host.md` § Modül tablosu |
| Bir kaynak dosyanın ne yaptığı (dosya dosya; kapsam bütün paketler, `pnpm harita:kapsam`) | host: `docs/harita/host-dosyalar.md` · masaüstü: `docs/harita/masaustu-dosyalar.md` · Cep: `docs/harita/cep.md` · diğer paketler: `docs/harita/paketler.md` |
| Gömülü Claude terminali: akış (soru kutusu → PTY → kancalar → xterm), güvenlik modeli, dosya dizini, bilinen sınırlar, `terminal.*` RPC'leri, `ofis:terminal` kanalı, göç 026 | `docs/harita/terminal.md` |
| Host açılış sırası, görev → kuyruk → adaptör → rapor, kalkan, Cep senkronu | `docs/harita/host.md` § Akış izleri |
| Hangi RPC hangi dosyada işlenir, sözleşmesi nerede | `docs/harita/rpc.md` § 2 (tam ad listesi: `packages/contracts/src/rpcMetot.ts`) |
| Hangi olay kimden yayınlanır | `docs/harita/rpc.md` § 3 |
| Yeni RPC ekleme adımları | `docs/harita/rpc.md` § 4 |
| ofis.db tabloları, göçler, ER diyagramı, indeksler | `docs/harita/veri-ofis-db.md` |
| Yeni tablo/kolon ekleme | `docs/harita/veri-ofis-db.md` § 6 |
| Kişisel kasa (kisisel.db) tabloları, şifreli alanlar, ER | `docs/harita/veri-kisisel.md` § 1–2 |
| ofis.yaml anahtarları ve şemaları; Keychain servis adları | `docs/harita/veri-kisisel.md` § 4–5 |
| Masaüstü ekranı → bileşen/mantık/test dosyası | `docs/harita/masaustu.md` § 3 |
| main/preload köprüsü, IPC kanalları | `docs/harita/masaustu.md` § 1–2 |
| CSS, tema, Meanval renkleri | `docs/harita/masaustu.md` § 4 |
| Paketleme, simge, otomatik kurulum | `docs/harita/masaustu.md` § 5 |
| contracts, mobil-protokol, role (röle; role.db/soru.db), sahne-model, yerlesim | `docs/harita/paketler.md` |
| Meanval Cep (PWA) ekranları ve çekirdeği | `docs/harita/paketler.md` § apps/cep |
| Hangi belge ne için (plan, spike, kabul, gece turları) | `docs/harita/paketler.md` § docs/ |
| Görev yaşam döngüsü, kalkan, host açılış/kapanış/kesinti, config, rutin, outbox, İş Kabul, not → görev akışları | `docs/harita/akislar.md` |
| Netleştirme changeset, fatura (alacak → taslak → kesildi) ve ek iş fiyatı (kapsam → kart → P1 → taksit) akışları | `docs/harita/akislar-musteri.md` |
| Bir kaydın durum makinesi (görev, koşu, onay, proje vb.) | `docs/harita/durumlar.md` |
| Meanval Cep akışları ve ekran ağacı | `docs/harita/cep.md` |
| Host neden kapandı (boşta kapanma koşulları) | `docs/harita/akislar.md` (kapanış); kaynak `packages/host/src/baslat/bosta.ts` |
| Telefondan yönetici (root) komutu: `ofis-yonetici`, yönetici soketi, Cep onay kartı, kök yardımcı `meanval-kok`, kurulum ve iptal | akış `docs/harita/akislar.md` §11; dosyalar `docs/harita/host-dosyalar.md` § Yönetici; Cep `docs/harita/cep.md`; belge `docs/yonetici-komutlari.md` |
| Ortam değişkenleri (`OFIS_*`, `SAHTE_*`, `ROLE_*`) | `docs/harita/paketler.md` § Ortam değişkenleri |
| Test nereye yazılır | `docs/harita/host.md` § Test düzeni; masaüstü: `docs/harita/masaustu.md` (bölüm başlarındaki "Testler" satırları) |
| Veri dizini düzeni (ofis.db, kisisel.db, soket, token, loglar) | `docs/harita/veri-kisisel.md` § Veri dizini; yol kaynağı `packages/host/src/yollar.ts` |

## Haritada yoksa

- Kavramlar, güvenlik modeli, uzun akış anlatımı: `docs/YAPAY-ZEKA-REHBERI.md` (sayıları eski olabilir).
- Hâlâ yoksa dar arama: `rg -n "<sembol>" packages apps --type ts` — bulduğunu ilgili harita dosyasına ekle.
