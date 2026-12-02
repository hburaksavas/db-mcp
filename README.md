# Oracle Analysis MCP

IntelliJ IDEA ve VS Code için yerel stdio MCP sunucusu. Yalnızca Oracle katalog sorgularını ve DDL metni almayı sunar. Uygulama tablolarını sorgulama, prosedür çalıştırma ve DDL uygulama aracı yoktur.

## HTTP ile kullanım

Node.js 22 veya üzeriyle proje dizininde `npm ci` çalıştırın. İlk Oracle bağlantısı için `npm run setup` ile profil oluşturun ve parola ortam değişkenini sunucuyu başlatacak terminalde erişilebilir yapın. Ardından `npm start` çalıştırın. Sunucu yalnızca bu bilgisayarda `http://127.0.0.1:3000` adresini dinler. Portu `PORT` ile belirleyebilirsiniz. Bu modda istemci standart HTTP GET kullanır. Stdio MCP istemcileri için ayrı başlangıç komutu `npm run start:mcp` olarak sunulur.

Tarayıcıda [Bağlantı profilleri](http://127.0.0.1:3000/) ekranını açabilirsiniz. Profil adını, servis adresini, Oracle kullanıcısını ve şemaları girin. Windows’ta **Parolayı gir** seçeneğiyle Oracle parolasını yazabilir veya **Ortam değişkeni kullan** yöntemini seçebilirsiniz. Doğrudan girilen parola Windows DPAPI ile mevcut kullanıcı hesabına bağlı olarak şifrelenir. Ardından **Profili kaydet** seçeneğini kullanın. Kayıtlı profilin **Bağlantıyı sına** düğmesi Oracle oturumunu ve katalog erişimini kontrol eder. **Kaydetmeden sına** ile formdaki bilgileri profil oluşturmadan deneyebilirsiniz. **Sil** seçeneği onaydan sonra seçili profili kaldırır. Yeni profiller hemen kullanılabilir. Parola ortam değişkenini sunucu başladıktan sonra Windows'ta tanımladıysanız yeni bir terminalden sunucuyu yeniden başlatın.

HTTP erişimi olan bir AI istemcisine **“Önce `GET http://127.0.0.1:3000/api/guide` yanıtını oku, ardından istediğim Oracle nesnesini rehbere göre incele”** diyebilirsiniz. [JSON rehberi](http://127.0.0.1:3000/api/guide) profil seçimini, synonym çözümlemeyi, imza seçimini, sayfalamayı ve tüm katalog işlemlerinin güncel parametre şemalarını içerir. Yerel adres istemcinin çalıştığı bilgisayara aittir.

[Örnek HTTP istekleri](examples/oracle.http) veya tarayıcı ile deneyebilirsiniz.

- `GET /api/profiles` yapılandırılmış profil ve şemaları listeler.
- `GET /api/profiles/{profil}/packages/{paket}?owner=APP` paket bildirimini ve gövdesini okur. `owner` isteğe bağlıdır. Uzun sonuçlarda `next` nesnesini URL kodlamalı JSON olarak `cursor` parametresinde gönderin.
- `GET /api/profiles/{profil}/packages/{paket}/routines/{uye}?limit=500` imzaları veya kaynağı getirir. `select_signature` sonucunda seçilen adayın `id` değerini `signature` parametresiyle gönderin. Devam için `offset=nextOffset` kullanın.
- Diğer katalog işlemleri için `GET /api/metadata/{araç_adı}` kullanılır. Örneğin `/api/metadata/find_objects?profile=test&owner=APP_CORE&term=ORDERS`. Parametreler araçla aynıdır; yanıt doğrudan JSON döner.

Yerel HTTP hizmeti aynı bilgisayardaki süreçlere açıktır. Kurum içi çok kullanıcılı dağıtım kullanıcı kimlik doğrulaması ve profil bazlı yetkilendirme gerektirir.

## Kurulum

Node.js 22 veya üzeri ile proje dizininde `npm ci` çalıştırın. VS Code ile proje kökünü açın. Copilot ajanı kökteki `.mcp.json` dosyasını kullanır. Sohbette “oracle-analysis aracını kullanarak bağlantı profillerini listele” diyerek erişimi kontrol edebilirsiniz. Eski yapılandırmayı kullanan bir çalışma alanında geçiş yaparken `.vscode/mcp.json` içindeki `oracle-analysis` kaydını kaldırıp pencereyi yeniden yükleyin. IntelliJ IDEA'da Settings → Tools → AI Assistant → Model Context Protocol (MCP) altında stdio bağlantısı ekleyin. `examples/intellij.json` yapılandırmasını kullanın. Depoyu taşırsanız mutlak yolu güncelleyin.

## Oracle profilleri

Profil olmadan sunucu açılır. `examples/profiles.json` içeriğini kullanıcı dizininizin altındaki `.oracle-mcp/profiles.json` dosyasına kopyalayın. Alternatif dosya yolu için `ORACLE_MCP_CONFIG` ortam değişkenini kullanabilirsiniz. Her bağlantı için ayrı bir profil anahtarı ekleyin. Şema ve nesne adlarını Oracle sözlüğünde göründükleri biçimde girin. Parolayı profilin passwordEnv alanında isimlendirdiğiniz ortam değişkenine koyun. IDE sürecinin bu değişkeni devralmasını sağlayın. Profil değişince MCP sürecini yeniden başlatın.

Oracle Thin sürücüsü ve sorgulardaki sayfalama için Oracle Database 12.1 veya üzeri hedeflenir. DBA ile ayrı bir metadata hesabı ve gereken katalog görünürlüğünü tanımlayın. Araçlar SYS.ALL_* görünümlerini kullanır. Başka şemaların kaynak kodu ve GET_DDL erişimi ayrıca doğrulanmalıdır. Boş bir liste yalnızca bu hesapla görünen sonuçları ifade eder. Profildeki şema listesi istenebilecek nesneleri sınırlar. Bu nesnelerin kaynak ve tanımları başka şemalara referans içerebilir.

## TNS alias ile bağlantı

`tnsnames.ora` içinde `APP_TEST` gibi bir alias varsa bağlantı adresi alanına bu adı girin. **TNS klasörü** alanına dosyanın bulunduğu klasörü yazabilir veya alanı boş bırakıp sunucunun `TNS_ADMIN` ortam değişkenini kullanabilirsiniz. Profildeki `configDir` önceliklidir.

PowerShell'de geçerli terminal için örnek

```powershell
$env:TNS_ADMIN = 'C:\oracle\network\admin'
npm start
```

Hem `TNS_ADMIN` hem `configDir` bir klasörü gösterir. Ayar HTTP ve MCP bağlantılarında geçerlidir. Sürücü Thin modunda çalıştığından `sqlnet.ora` ayarlarını okumaz ve Oracle kurulumunun `network/admin` klasörünü kendiliğinden aramaz.

## İlk analiz

Sohbette “Test profilindeki APP şemasında sipariş iptal akışını bul. Paket gövdesindeki ilgili satırları göster ve hangi tablolara yazıldığını açıkla.” diye sorun. Önce list_profiles ile bağlantıyı, ardından find_objects, find_comments ve search_source ile nesneleri bulun. get_source satırları, describe_object imzaları ve derleme hatalarını, dependencies doğrudan nesne bağımlılıklarını, foreign_keys kolon eşleşmelerini, get_ddl tam tanımı verir. Büyük sonuçlarda nextOffset ile devam edin. Dinamik SQL hedefleri ve wrapped paketlerin içeriği statik analizle eksik kalabilir.

## Bağlantı geldiğinde ilk kontrol

Sohbette örneğin “test profilinin APP şemasındaki PKG_ORDERS için PACKAGE BODY türüyle check_metadata_access çalıştır” deyin. Önceden bildiğiniz bir nesne seçin. Araç nesnenin katalog kaydını, kaynak satırlarını, doğrudan bağımlılık kayıtlarını ve DDL erişimini ayrı ayrı sınar. Sonuç yalnızca seçilen nesne ve tür için geçerlidir. `visible` sorgunun sonuç verdiğini, `no_visible_rows` görünür kayıt bulunamadığını, `query_failed` Oracle sorgusunun hata verdiğini gösterir. Tablo gibi PL/SQL kaynağı olmayan türler için kaynak kontrolü `not_applicable` döner.

Yerel MCP profil ve kapsam testlerini Oracle bağlantısı olmadan `npm test` ile çalıştırabilirsiniz.

## Hazır analiz soruları

MCP promptlarını destekleyen bir istemcide aşağıdaki şablonları seçebilirsiniz. Şablon hedefleri ve inceleme adımlarını modele iletir. Metadata araçlarını sohbet istemcisi çağırır.

| Şablon | Girdiler | İnceleme |
| --- | --- | --- |
| `analyze_package` | Profil, şema, paket, isteğe bağlı alt program | İmzalar, iş kuralları, yazılan tablolar ve hata yolları |
| `column_impact` | Profil, şema, tablo, kolon | Kolonun doğrulanmış kullanımları ve tablonun olası bağımlıları |
| `compare_objects` | İki tarafın profil, şema ve nesne adları, ortak nesne türü | Kaynak veya DDL farkları ve olası davranış değişiklikleri |

Örneğin paket gövdesi karşılaştırırken tür olarak `PACKAGE BODY` seçin. İstemciniz şablon seçimi sunmuyorsa aynı isteği sohbete “dev ve test profillerinde APP.PKG_ORDERS paket gövdelerini karşılaştır, değişen iş kurallarını satırlarıyla göster” şeklinde yazabilirsiniz.

## Zamanlanmış işleri inceleme

“Test profilinde APP şemasındaki hangi Scheduler işlerinin tanımında PKG_ORDERS geçiyor? Çağrı metnini ve sonraki çalışma zamanını göster.” sorusu için `find_scheduler_jobs` kullanılır. Araç işin kendi eylemini ve bağlı olduğu görünür programın eylemini getirir. Profilde izinli diğer şemalardaki programlar da çözümlenir. Birden fazla şemada iş aranacaksa her iş sahibi için aramayı tekrarlayın.

Terimi boş bırakmak seçili şemadaki görünür işleri listeler. Program eylemi görünmüyorsa sonuçta boş kalır. İsim veya metin eşleşmesi bir adaydır; gerçek prosedür çağrısını eylem metninden kontrol edin. Zincir adımları ve dinamik çağrılar ayrıca inceleme gerektirir.

## Kaynağı satır numarasıyla okuma

Örneğin bir arama 4320. satırı bulursa `get_source` çağrısında `startLine: 4315` ve `lineCount: 11` kullanarak eşleşmenin her iki yanındaki beşer satırı okuyabilirsiniz. Satır numaraları 1’den başlar. Tek çağrıda 1–100 kaynak satırı döner. Devam sayfası için aynı başlangıç ve satır sayısını koruyup `offset` alanına `nextOffset` değerini verin. Varsayılan başlangıç 1, sayfa boyutu 100’dür.

## Bir prosedürü çağıran kodu bulma

Örneğin “Test ortamında APP.PKG_ORDERS.CANCEL_ORDER prosedürünü çağıran yerleri overload bazında ve kaynak satırlarıyla göster” diye sorabilirsiniz. `find_identifiers` ile önce paketteki `DECLARATION` kayıtlarından ilgili sembolün `signature` değerini bulun. Sonra çağıran kodun aranacağı her izinli şemada aynı imza ve `usage=CALL` ile sorgulayın. Bu ikinci sorguda `object` ve `type` boş bırakıldığında başka paketlerdeki çağrılar da aranır. Sonuçtaki nesne ve satırla `get_source` kullanarak çevresindeki kodu okuyabilirsiniz.

Görünür çağrı sayısı derleyicinin topladığı kayıtlarla sınırlıdır. `describe_object` aracının `plscope_settings` bölümü nesnenin derleme ayarını gösterir. Paket bildirimi ve gövdesinin ayarları ayrı döner. Derleme kaydı eksikse kaynak metni üzerinden incelemeye devam edilir.

## Terminalden canlı erişim doğrulaması

`npm run verify` tanımlı profilleri ve izinli şemaları listeler. Bu çağrı için Oracle bağlantısı gerekmez. Bilinen bir nesnenin erişimini uçtan uca sınamak için proje dizininde şu komutu çalıştırın.

```sh
npm run verify -- test APP PKG_ORDERS "PACKAGE BODY"
```

Komut yerel MCP sürecini başlatır, Oracle erişim kontrollerini raporlar ve görünürse ilk kaynak satırını ve ilk DDL parçasını okur. Konsola yalnızca durum ve boyut bilgisi yazılır. Nesne, ilgili kaynak veya DDL okunamazsa çıkış kodu 1 olur. Bağımlılık listesinin boş olması tek başına hata sayılmaz.

## Paket içinde arama

“Test profilinde APP.PKG_ORDERS paket gövdesinde CANCEL_REASON geçen satırları göster” isteğinde `search_source` aracı `object=PKG_ORDERS` ve `type=PACKAGE BODY` filtrelerini kullanabilir. Filtreleri vermediğinizde arama seçili şemanın görünür kaynaklarını kapsar. Her sonuçta satırdaki ilk eşleşmenin sütunu (`MATCH_COLUMN`), alıntının başlangıç sütunu (`EXCERPT_START`) ve ilgili kod parçası yer alır. Sütunlar 1’den başlar.

## INVALID nesneleri inceleme

“Test profilinde APP şemasındaki INVALID nesneleri listele. Derleme hatalarını ilgili kaynak satırıyla göster.” isteği için `diagnose_invalid` şablonunu kullanabilirsiniz. İsteğe bağlı `object` alanı belirli bir nesneye odaklanır. `find_objects` aracındaki `status` filtresi desteklenen nesne türlerine uygulanır. `describe_object` içindeki `errors` bölümü hata veya uyarı türünü, Oracle mesajını, satırı, sütunu ve görünürse kaynak metnini verir. Görünür hata kaydı bulunmadığında teşhis eksik kalabilir.

## Paketin tamamını okuma

“PKG_ORDERS kaynağını getir” isteği için `read_package` şablonu ve `get_package_source` aracı kullanılır. Aynı ad farklı ortamlarda bulunuyorsa profil ve şema ile seçim yapılır. Araç varsayılan olarak PACKAGE ve PACKAGE BODY bölümlerini bu sırayla okur. Yalnızca gövde için `part=body`, yalnızca bildirim için `part=spec` seçilebilir. Uzun kaynaklarda `next` değerini aynı hedef ve bölüm seçimiyle sonraki çağrının `cursor` alanına verin. `next=null` okumanın sonudur. Sayfalar ayrı katalog sorgularıdır; okuma sırasında yeniden derlenen paketlerde sürüm tutarlılığı garanti edilmez.

## Bağlantı sihirbazı

Proje klasöründe `npm run setup` çalıştırın. Profil adı, Oracle servis adresi, kullanıcı adı, izinli şemalar ve parola ortam değişkeninin adını girin. Yeni bağlantılar için komutu tekrarlayın. Eski profiller korunur. Sihirbaz parolanın kendisini istemez.

Windows'ta örneğin `dev` profilinin parolasını kullanıcı ortam değişkenine kaydetmek için PowerShell'de şu komutu çalıştırabilirsiniz. Parola ekranda veya komut geçmişinde görünmez. Kullanıcı ortam değişkenleri Windows kimlik bilgisi kasasından ayrı tutulur.

```powershell
$oracleSecret = Read-Host 'Oracle parolası' -AsSecureString
[Environment]::SetEnvironmentVariable('ORACLE_DEV_PASSWORD', [Net.NetworkCredential]::new('', $oracleSecret).Password, 'User')
```

IDE'yi yeniden açtığınızda her iki IDE aynı profili kullanabilir. Profil listesini `npm run verify` ile kontrol edebilirsiniz.

### Başka şemadaki paket için synonym kullanma

Örneğin kullanıcı `METADATA_READER`, profil şemaları `APP,APP_CORE` ve `APP.PKG_ORDERS` synonym hedefi `APP_CORE.PKG_ORDERS_V2` olsun. `get_package_source` aracına profil ve `object=PKG_ORDERS` verildiğinde izinli şemalar tam adla aranır. İsterseniz `owner=APP` ile ilk aramayı sınırlandırabilirsiniz. Yerel synonym zinciri izinli şemalar içinde izlenir. Tek hedef varsa erişilebilen kaynak satırları döner. Sonuçtaki `resolution.candidates` gerçek paket adını, sahibini ve onu işaret eden adları gösterir. Devam sayfalarında gerçek sahip ve paket adını kullanın.

Birden fazla hedef varsa `choose_target` sonucu gelir. Döngü, görünmeyen paket, profil dışındaki şema veya uzak veritabanı bağlantısı ayrıca bildirilir. Arama profil kapsamındaki görünür adlarla sınırlıdır; Oracle oturumunun bütün ad çözümleme kurallarını taklit etmez.

## Tek paket üyesini okuma

“PKG_ORDERS.CANCEL_ORDER kaynağını getir” isteği için `get_routine_source` aracına paket ve üye adını ayrı girin. Synonym çözümlemesi paket okuma ile ortaktır. Bildirim ve gövdenin toplamında bir yanıt en çok 500 kaynak satırıdır. `lineCount` ile daha küçük bir sınır seçilebilir. `nextOffset` doluysa devamı kullanıcı isteğiyle, aynı hedef ve imza ile okunur. Sınır istemciye dönen satırlara uygulanır; sunucu üyeyi bulmak için seçilen paketin görünür kaynaklarını tarar.

Aynı adlı farklı imzalar varsa araç seçilecek adayları verir. Paket bildirimi ve gövdesi arasında eşleşmeyen başlıklar ayrı aday olarak kalabilir. Yerel iç prosedürler paket üyesi sayılmaz. Koşullu derleme, desteklenmeyen sözdizimi veya eksik sınır için `boundary_unknown`; sarılmış kaynak için `wrapped` bildirilir. Sayfalar arasında paket değişirse okumayı baştan başlatın.
