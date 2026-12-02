# Oracle Metadata

Java 17 ve Spring Boot ile çalışan yerel Oracle metadata uygulaması. Bağlantı yönetimi ve metadata inceleme ekranı aynı JAR içinde sunulur. MCP sunucusu veya Node.js çalışma bağımlılığı yoktur.

## Çalıştırma

JDK 17 veya üzeri gerekir; derleme hedefi Java 17'dir. `JAVA_HOME` JDK dizinini göstermelidir. Maven Wrapper ilk derlemede Maven ve bağımlılıkları indirir.

```powershell
.\mvnw.cmd clean verify
java -jar target/oracle-metadata-1.0.0.jar
```

Linux/macOS: `./mvnw clean verify`. Geliştirme: `./mvnw spring-boot:run`. Paketlenmiş uygulama yalnızca Java gerektirir; Oracle Client kurulmaz.

Ön yüz: http://127.0.0.1:3000 — API rehberi: http://127.0.0.1:3000/api/guide

Varsayılan adres `127.0.0.1`, port `3000`'dir. `PORT` ile port değiştirilebilir. Uygulama yerel kullanım içindir; Host ve Origin kontrolleri yerel istekleri kabul eder.

## Bağlantı tanımlama

Ön yüzde profil adı, Oracle kullanıcısı, bağlantı adresi ve izinli şemaları girin. Parolayı doğrudan yazabilir veya sunucu sürecinin okuyabildiği bir ortam değişkenini seçebilirsiniz. Kaydetmeden ve kaydettikten sonra bağlantı sınanabilir. Sınama katalog sorgusu çalıştırır; tüm katalog yetkileri için `check_metadata_access` kullanın.

```text
db-host:1521/app_service
host1:1521,host2:1522,host3:1523/app_service
jdbc:oracle:thin:@//db-host:1521/app_service
APP_TEST
```

Tam `(DESCRIPTION=...)` tanımları da kullanılabilir. TNS alias için TNS klasörüne `tnsnames.ora` dosyasının klasörünü yazın. Profildeki `configDir`, sunucunun `TNS_ADMIN` değerinden önceliklidir. Ayar bağlantı başına JDBC özelliğidir; farklı profiller farklı klasörler kullanabilir. Boş satırlar ve `#` yorumları dosyada kalabilir. Her host/port ayrı `ADDRESS`, servis ise `CONNECT_DATA` içindeki `SERVICE_NAME` ile tanımlanır.

Profiller `${user.home}/.oracle-mcp/profiles.json` dosyasındadır. Önceki ortam değişkeni tabanlı profiller taşınmadan kullanılabilir. Yeni konum için `ORACLE_METADATA_CONFIG` belirleyin; eski `ORACLE_MCP_CONFIG` de geçiş uyumluluğu için okunur. Profil dosyası yeniden başlatma gerektirmeden okunur. Örnek: [examples/profiles.json](examples/profiles.json).

Doğrudan girilen parolalar Java AES-256-GCM ile şifrelenir. Anahtar yanındaki `profiles.json.key` dosyasında, yalnızca dosya sahibine erişim izniyle saklanır. Profil ve anahtar birlikte yedeklenmelidir. Alternatif olarak `ORACLE_METADATA_KEY` içine Base64 kodlanmış 32 baytlık anahtar verilebilir. Anahtar değişirse mevcut parolalar çözülemez. Ortam değişkeni yönteminde parola dosyaya yazılmaz.

Eski Windows DPAPI `protectedPassword` kayıtları korunur, ancak Java sürümünde çözülmez: bu profilleri silip yeniden tanımlayın veya `passwordEnv` biçimine geçirin. API parola veya şifreli parola döndürmez.

## Metadata API

`GET /api/guide` işlemleri, parametre JSON şemalarını, varsayılanları ve sayfalama kurallarını canlı işlem kayıtlarından üretir. Örnek istekler: [examples/oracle.http](examples/oracle.http).

| İşlem | Bilgi |
| --- | --- |
| `schema_overview` | Tür ve geçerlilik durumuna göre nesne sayıları |
| `find_objects` | Nesneler, türleri, VALID/INVALID durumu |
| `describe_object` | Kolonlar, yorumlar, constraint'ler, indeksler, tetikleyiciler, prosedürler, argümanlar, derleme hataları, synonym'ler, PL/Scope ayarları, sequence'ler, view/MView özellikleri, partition'lar, tipler ve görünür grant'ler |
| `find_comments` | Tablo/kolon açıklamalarında arama |
| `foreign_keys` | Gelen/giden yabancı anahtarlar ve kolon eşleşmeleri |
| `dependencies` | Kullanan/kullanılan nesneler |
| `search_source` | Kaynak metin arama ve satır numaraları |
| `get_source` | Numaralı kaynak satırları |
| `get_package_source` | Paket bildirimi/gövdesi ve yerel synonym çözümleme |
| `get_routine_source` | Tek paket üyesi ve overload seçimi |
| `find_identifiers` | PL/Scope imzaları ve çağrı yerleri |
| `find_scheduler_jobs` | İş/program tanımları ve zamanlama |
| `get_ddl` | DDL metni; yürütülmez |
| `check_metadata_access` | Nesne/kaynak/bağımlılık/DDL erişim kontrolleri |

İşlemler `GET /api/metadata/{işlem}?profile=test&owner=APP&...` üzerinden çağrılır. Bilinmeyen alanlar, yinelenen parametreler, geçersiz türler ve kapsam dışındaki şemalar reddedilir. İsimler Oracle sözlüğündeki harf biçimiyle kullanılmalıdır. `owner`, paket işlemlerinde isteğe bağlıdır; izinli şemalarda tek hedef aranır. Diğer işlemlerde zorunludur.

Genel sayfalama `rows` ve `nextOffset` döndürür. Aynı filtrelerle `offset=nextOffset` gönderin; `null` sondur. Kaynak için `startLine`, `lineCount` (veya `limit`) kullanılabilir. `get_source` 100, rutin kaynağı 500 satırla sınırlıdır. DDL 1000 karakterlik parçalardır. Paket kaynağında `next` nesnesini URL kodlamalı JSON olarak `cursor` parametresine verin; `next=null` sondur. `select_signature` durumunda `options[].id` değerini `signature` olarak gönderin. Java sürümünde rutin imzaları yeniden üretilir; eski devam imzalarını kullanmayın.

Kolay yollar korunur:

```text
/api/profiles/test/packages/PKG_ORDERS?owner=APP
/api/profiles/test/packages/PKG_ORDERS/routines/CANCEL_ORDER?owner=APP&limit=500
```

Profil işlemleri: `GET /api/profiles`, `POST /api/profiles`, `DELETE /api/profiles`, `POST /api/profiles/test`. Kaydetme gövdesi `profile`, `user`, `connectString`, `schemas` ve `password` veya `passwordEnv` içerir; `configDir` isteğe bağlıdır. Silme ve kayıtlı profil sınaması `{"profile":"test"}` alır. Kaydetmeden sınama, profil adı hariç aynı bağlantı alanlarını alır.

## Erişim sınırı

Yalnızca kodda tanımlı `SYS.ALL_*` katalog sorguları ve DDL okumak için `SYS.DUAL` üzerinden `DBMS_METADATA`/`DBMS_LOB` çağrıları çalıştırılır. Kullanıcıdan SQL kabul eden uç nokta yoktur. Tablo/view satırları, örnek veri, kolon değerleri ve histogramlar okunmaz. DML, DDL yürütme ve iş/prosedür çalıştırma yoktur. Bağlantılar `SET TRANSACTION READ ONLY` ile açılır; girişler bind parametreleridir.

Veritabanı seviyesinde de sınır için DBA yalnızca gerekli katalog yetkilerine sahip ayrı bir metadata hesabı oluşturmalıdır; iş tablolarında `SELECT`/DML yetkileri vermeyin. Salt okunur işlem tek başına tablo okumayı engellemez: uygulamadaki sınır sabit sorgularla, veritabanındaki sınır hesap yetkileriyle sağlanır.

Oracle Database 12.1+ hedeflenir. Görünen metadata hesabın yetkilerine bağlıdır. Boş sonuç nesnenin yokluğu, gizli olması veya PL/Scope kayıtlarının toplanmaması anlamına gelebilir. Başka şema kaynakları ve `GET_DDL` erişimi ayrıca doğrulanmalıdır. Uzak synonym'ler izlenmez; yerel zincirler izinli şemalarla sınırlıdır. Dinamik SQL bağımlılıkları ve wrapped kaynaklar tam analiz edilemez. Kaynak ve DDL metinleri literal değerler ve başka şema isimleri içerebilir. Sayfalar arasında yeniden derleme olursa okumaya baştan başlayın.

## Doğrulama

`./mvnw clean verify` Java testlerini çalıştırır ve çalıştırılabilir JAR üretir. Testler Oracle olmadan parametre/kapsam sınırlarını, HTTP sözleşmelerini, katalog sorgularını, paket çözümlemesini, kaynak sayfalamayı ve parola saklamayı doğrular. Canlı Oracle için ön yüzde bağlantıyı sınayın ve bilinen nesnede `check_metadata_access` çalıştırın.
