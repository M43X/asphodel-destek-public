# ASPHODEL DESTEK — MicUp

> **ASPHODEL** resmi projesi · **Designed By STA** · Bu depoda gerçek token veya şifre bulunmaz.

MicUp üzerinde çalışan, kalıcı SQLite veritabanı kullanan, Türkçe arayüzlü **destek / başvuru / şikayet sistemi**.

**Discord botu değildir.** Discord API'sine bağlanmaz; MicUp'ın Fluxer tabanlı REST ve Gateway altyapısını (`https://micup.gg/api`, `wss://micup.gg/gateway`) kullanır. `discord.js` bağımlılığı yoktur; gateway istemcisi doğrudan `ws` ile yazılmıştır.

---

## Özellikler

- Üç talep kategorisi: **Yetkili Alım Başvuru**, **Şikayet**, **Soru & Destek**
- Kanal içi buton + popup form (modal) akışı; talep oluşturma, üstlenme, çözme ve ret
- Üstlenilen talep için talep sahibi + yetkili + bot'a özel geçici görüşme kanalı; kapanışta arşiv ve DM logu
- Ayrı işlem kanalları: destek-log ve şikayet-logu. Buton kanalına işlem logu yazılmaz
- Web izleme/yönetim paneli: canlı talepler, loglar, istatistikler, yetkiler ve ayarlar
- MicUp OAuth2 ile web girişi, CSRF korumalı oturumlar
- Bakım modu ve canlı interaction gözleme araçları

---

## Mimari notu

MicUp'ın `/.well-known/fluxer` belgesi REST, gateway ve medya adreslerini tanımlar. Proje bu uç noktaları kullanır; buton/modal akışı gateway `INTERACTION_CREATE` olayları üzerinden yürür. Bot, gateway mesajında metin boş gelse de içeriği REST'ten okur. Prefix komutlarının öneki `*`'dır.

Web paneli bot akışından ayrı bir uygulamadır; bot yanıtlarında panel bağlantısı paylaşılmaz.

---

## Gereksinimler

- Node.js **22.13+** (yerleşik `node:sqlite` modülü kullanılır)
- npm
- MicUp üzerinde oluşturulmuş bir uygulama ve bot token'ı
- Web panelini herkese açacaksanız ters proxy + HTTPS önerilir

---

## Kurulum

```bash
git clone https://github.com/M43X/asphodel-destek-public.git
cd asphodel-destek-public
npm install
cp .env.example .env
npm run db:init
npm start
```

Ardından tarayıcıda `PUBLIC_BASE_URL` adresini açın.

### `.env` ayarları

| Değişken | Açıklama |
|---|---|
| `MICUP_TOKEN` | MicUp bot token'ı. Boş bırakılırsa panel çevrimdışı modda çalışır. |
| `MICUP_CLIENT_ID`, `MICUP_CLIENT_SECRET` | Web girişi için MicUp OAuth2 uygulama bilgileri. |
| `GUILD_ID` | Hedef MicUp sunucusu. |
| `PANEL_CHANNEL_ID` | Destek paneli butonlarının gönderileceği kanal. |
| `LOG_CHANNEL_ID` | İşlem logları için ayrı kanal; boşsa log gönderilmez. |
| `COMPLAINT_LOG_CHANNEL_ID` | Şikayet taleplerinin işlem logları için ayrı kanal. |
| `CASE_CHANNEL_CATEGORY_ID` | Özel görüşme kanallarının açılacağı kategori (opsiyonel). |
| `OWNER_IDS`, `ADMIN_IDS`, `STAFF_IDS` | Kullanıcı ID bazlı yetkiler. |
| `STAFF_ROLE_IDS`, `ADMIN_ROLE_IDS` | Rol bazlı yetkiler. |
| `MONITOR_USER`, `MONITOR_PASS` | İzleme paneli girişi (örnek: `admin` / `1234`). Canlı ortamda değiştirin. |
| `WEB_HOST`, `WEB_PORT`, `PUBLIC_BASE_URL` | Web sunucusu ve herkese açık adres. |
| `SESSION_SECRET` | Oturum/CSRF imzaları için rastgele gizli anahtar. Mutlaka değiştirin. |
| `TRUST_PROXY` | HTTPS/ters proxy arkasında `1`. |
| `DATABASE_PATH` | SQLite yolu (varsayılan `./data/asphodel-destek.db`). |

Token'ı kaynak koda veya sohbete yazmayın; yalnızca `.env` içinde tutun.

### MicUp uygulaması ve davet

1. MicUp → **Ayarlar → Uygulamalar → Yeni uygulama**.
2. Botu oluşturun ve token'ı kopyalayın; `.env` içine `MICUP_TOKEN` olarak yazın.
3. Web girişi kullanacaksanız OAuth2 yönlendirme adresini `PUBLIC_BASE_URL` ile eşleşecek şekilde ayarlayın.
4. Davet bağlantısı:

```text
https://micup.gg/oauth2/authorize?client_id=UYGULAMA_ID&scope=bot&permissions=3169280
```

Botun panel kanalında **Mesaj Gönder**, **Embed Bağlantıları Gönder** ve **Mesaj Geçmişini Oku**; özel kanal açabilmek için **Kanalları Yönet** yetkisi olmalıdır.

---

## Kullanım

### Kullanıcı

1. `destek` kanalındaki panel mesajında **Yetkili Alım Başvuru**, **Şikayet** veya **Soru & Destek** butonuna basın.
2. Açılan formda açıklamayı yazın ve önceliği seçin.
3. Talebiniz kaydedilir, kanalda duyurulur ve size onay verilir.

Kanalda `*destek`, `*talep` veya `*asphodel` yazmak da panel mesajını gönderir.

### Yönetici

Bot her açılışta iki slash komutunu MicUp REST üzerinden kaydeder/günceller:

| Komut | Açıklama |
|---|---|
| `/kurulum` | Eksik kanalları ve özel görüşme kategorisini açar, ayarları DB'ye yazar, panel mesajını gönderir. |
| `/kurulum-iptal` | Yalnızca `/kurulum` ile açılmış kanalları ve ayarları temizler. |

Karşılıkları prefix ile `*kurulum` ve `*kurulum-iptal` şeklindedir. Komutlar yalnızca yöneticiler içindir.

Web panelde **Genel**, **Talepler**, **İstatistikler**, **Yetkiler**, **Ayarlar** ve **Loglar** sayfaları bulunur. Yetkililer kendi kategorilerindeki açık talepleri üstlenip çözebilir veya reddedebilir.

---

## Veritabanı

SQLite dosyası `data/asphodel-destek.db`; WAL modu ve `BEGIN IMMEDIATE` işlemleri kullanılır. Talepler `ASPHODEL-0001` biçiminde sıralı numaralanır. Ana tablolar: `tickets`, `ticket_history`, `case_messages`, `audit_logs`, `settings`, `sessions`, `users`, `staff`.

Yedekleme için veritabanı dosyasını kopyalamanız yeterlidir. `data/`, `logs/` ve `*.db` dosyaları `.gitignore` ile dışlanmıştır.

---

## Geliştirme

```bash
npm test                  # birim testleri
npm run probe             # REST/gateway yetenek kontrolü (yardımcı)
npm run watch:interaction # canlı INTERACTION_CREATE verisini izler
npm run maintenance:on    # bakım modu
npm run maintenance:off
npm run maintenance:status
```

Aynı token ile birden fazla bot process'i bağlanırsa gateway `4005 Already authenticated` hatası oluşur; tek process çalıştırın.

---

## Proje yapısı

```text
asphodel-destek/
├─ src/config/    # ayarlar ve sabitler
├─ src/core/      # logger, bakım modu, imzalı token yardımcısı
├─ src/db/        # SQLite şema ve erişim katmanı
├─ src/micup/     # REST + Gateway istemcisi (Discord API kullanılmaz)
├─ src/services/  # talepler, yetkiler, istatistikler, bildirimler
├─ src/web/       # HTTP sunucusu ve Türkçe HTML şablonları
├─ public/assets/ # CSS, logo ve dalga SVG
├─ scripts/       # db-init, probe, interaction watch, bakım modu
└─ tests/         # otomatik testler
```

---

## Güvenlik

Sırlar için [SECURITY.md](./SECURITY.md) dosyasına bakın. `.env` asla commit edilmez; örnek-panel bilgileri yalnızca yerel/test kullanımı içindir.

## Lisans

MIT — bkz. [LICENSE](./LICENSE).

---

© 2026 ASPHODEL · **Designed By STA**
