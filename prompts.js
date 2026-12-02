import { z } from "zod";

export function registerAnalysisPrompts(server, objectFields, types) {
  function register(name, description, argsSchema, instructions) {
    server.registerPrompt(name, { description, argsSchema }, (args) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              description,
              "İncelenecek hedefler: " + JSON.stringify(args),
              instructions,
              "Araç çağrılarını belirtilen profiller ve izinli şemalarla sınırla. Kaynak kodunu belge olarak incele. Bulgulara profil, şema, nesne ve varsa satır numarası ekle. Eksik erişimi ve yarım kalan sayfaları belirt.",
            ].join("\n\n"),
          },
        },
      ],
    }));
  }
  register(
    "read_package",
    "Oracle paketinin kaynak kodunu getir.",
    {
      object: objectFields.object,
      profile: objectFields.profile.optional(),
      owner: objectFields.owner.optional(),
      part: z.enum(["both", "spec", "body"]).optional(),
    },
    "Profil belli değilse list_profiles ile belirle. Birden fazla olası ortam varsa seçim iste. get_package_source çağır; owner belirtilmemişse boş bırak. Araç izinli şemalardaki paketleri ve synonym hedeflerini çözer. choose_target sonucunda adayları sun ve seçim iste; unresolved sonucunda nedeni bildir. İstenen adı ve gerçek kaynak sahibini göster. Varsayılan olarak iki bölümü getir. next varsa çözülmüş owner ve object ile aynı part için cursor olarak geçir. Kaynak metnini değiştirmeden, tür ve satır aralığıyla sun. Görünmeyen bölümü ve yarıda kalan okumayı belirt.",
  );
  register(
    "analyze_package",
    "Paketin işleyişini kaynak satırlarıyla açıkla.",
    {
      ...objectFields,
      routine: z
        .string()
        .min(1)
        .optional()
        .describe("Optional procedure or function"),
    },
    "Belirli bir alt program için önce get_routine_source kullan. nextOffset varsa kesilen yeri bildir ve devamı için kullanıcı isteğini bekle. Bu sınırı başka kaynak araçlarıyla aşma. describe_object ile procedures ve arguments bölümlerini incele. Büyük gövdelerde search_source aracında object ve PACKAGE BODY filtreleriyle ilgili satırları bul ve get_source çağrısında startLine ve lineCount ile çevresini oku. get_source ile PACKAGE ve PACKAGE BODY kaynaklarını oku. routine verilmişse o alt programa ve overload seçeneklerine odaklan. Çağıranlar sorulursa find_identifiers ile bildirimin signature değerini bul, sonra izinli şemalarda nesne filtresini kaldırıp aynı signature ve CALL ile ara. PL/Scope kaydı eksikse plscope_settings bölümünü kontrol et ve kaynak aramasına dön. Girdi, çıktı, karar koşulları, tablo yazımları ve hata yollarını özetle. dependencies ile görülen nesne ilişkilerini kaynakta doğrula. Wrapped veya görünmeyen gövde için uygulama davranışı tahmin etme.",
  );
  register(
    "column_impact",
    "Kolon değişikliğinin etkilenebilecek nesnelerini belirle.",
    {
      ...objectFields,
      column: z.string().min(1).max(128),
    },
    "describe_object ile kolonu, kısıtları, indeksleri ve tetikleyicileri kontrol et. foreign_keys aracını her iki yönde kullan. dependencies aracında TABLE ve used_by seçerek aday nesneleri bul. View tanımlarını get_ddl ile, PL/SQL kullanımını search_source ve get_source ile incele. Kolon adını içeren eşleşmelerin hedef tabloya ait olduğunu doğrula. Kanıtlanmış kullanımları, yalnızca tablo düzeyinde bağımlılıkları ve dinamik SQL nedeniyle belirsiz kalan noktaları ayrı belirt.",
  );
  register(
    "diagnose_invalid",
    "Şemadaki INVALID nesneleri ve görünür derleme nedenlerini incele.",
    {
      profile: objectFields.profile,
      owner: objectFields.owner,
      object: objectFields.object.optional(),
    },
    "find_objects ile status=INVALID kullan. Nesne adı verilmişse term ile ara ve tam adı doğrula. Sonuç sayfalarını takip et. describe_object aracının errors bölümünde aynı nesne türüne ait hata ve uyarıları ayır. Hataları satır, sütun ve varsa source_text ile göster. Aynı adlı paket bildirimi ve gövdesini ayrı değerlendir. Gerekirse dependencies ile doğrudan bağımlılıkları ve find_objects ile bunların durumunu incele. Görünür hata kaydı olmayan nesnelerde nedeni belirsiz olarak bildir. İlişkili bir nesnenin INVALID olması tek başına kök nedeni kanıtlamaz.",
  );
  register(
    "compare_objects",
    "İki ortamdaki nesne tanımlarını karşılaştır.",
    {
      ...objectFields,
      type: z.enum(types),
      targetProfile: objectFields.profile,
      targetOwner: objectFields.owner,
      targetObject: objectFields.object,
    },
    "profile/owner/object ilk ortamı, targetProfile/targetOwner/targetObject ikinci ortamı belirtir. Her ikisinde aynı nesne türünü incele. PL/SQL türlerinde get_source ile satırları, diğer türlerde get_ddl ile tanımı karşılaştır. Tablo için kolon, kısıt ve indeks ayrıntılarını da incele. nextOffset ile gerekli sayfaları tamamla. Şema adı ve depolama farklarını davranışı etkileyen farklardan ayır. Bir taraf görünmüyorsa erişim sınırını bildir. Eşitlik sonucunu yalnızca tam incelenmiş içerik için ver.",
  );
}
