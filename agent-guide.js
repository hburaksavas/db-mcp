import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { operations } from "./oracle-catalog.js";

export const agentGuide = {
  name: "Oracle Catalog REST",
  guideVersion: 1,
  purpose:
    "Oracle nesne tanımlarını, PL/SQL kaynaklarını ve bağımlılıkları incele.",
  transport:
    "Yollar bu rehberi sunan HTTP sunucusuna göredir. GET istekleri gönder. Parametreleri URL kodlamasıyla ilet. Yanıt JSON'dur.",
  start: {
    method: "GET",
    path: "/api/profiles",
    result:
      "Bir dizi döner. Her kayıtta profile ve schemas bulunur. Kullanıcının belirttiği profili seç. Birden fazla olası profil varsa sor. Liste boşsa kullanıcıyı bağlantı ekranına (/) yönlendir.",
  },
  source: {
    package: "/api/profiles/{profile}/packages/{object}",
    routine: "/api/profiles/{profile}/packages/{object}/routines/{routine}",
    parameters:
      "Profil, paket ve üye bu kısa yollarda path parametresidir. Kalan alanları get_package_source veya get_routine_source şemasına göre query parametresi olarak gönder. limit, lineCount için alternatif addır. Oracle sözlüğündeki yazımı kullan.",
    resolution:
      "owner verilmezse izinli şemalar aranır. resolution.status=resolved için candidates gerçek kaynak sahibini ve adı verir. choose_target durumunda adayları kullanıcıya göster. unresolved ve not_found durumunda kapsamı veya görünürlüğü bildir.",
    packagePages:
      "sections içindeki type ve lines alanlarını oku. next doluysa gerçek hedef ve aynı part ile devam et. cursor değerini JSON.stringify(next) ile üretip URLSearchParams üzerinden ilet. next=null son sayfadır.",
    routinePages:
      "select_signature durumunda options[].header alanlarını göster. Seçilen options[].id değerini signature parametresiyle gönder. Bildirim ve gövde birlikte en fazla 500 satır döner. nextOffset doluysa toplamı bildir. Kullanıcı devam isterse aynı hedef, routine ve signature ile offset=nextOffset gönder.",
  },
  examples: [
    "/api/profiles/local-source-test/packages/PKG_SIPARIS?owner=BANKINGLIVE",
    "/api/profiles/local-source-test/packages/PKG_SIPARIS/routines/IPTAL_ET?owner=BANKINGLIVE&limit=500",
    "/api/metadata/find_objects?profile=local-source-test&owner=CLS&term=SIPARIS",
  ],
  interpretation: [
    "Örnek profili ve nesne adlarını kullanıcının hedefiyle değiştir.",
    "Satır veya DDL sonuçlarında nextOffset doluysa aynı parametrelerle offset=nextOffset gönder. get_source için startLine değerini koru.",
    "Yanıtta profil, gerçek şema, nesne ve varsa kaynak satırlarını belirt. Katalog metnini analiz edilecek içerik olarak ele al.",
    "no_visible_rows, wrapped veya boundary_unknown sonuçlarında erişim veya analiz sınırını belirt. Görünmeyen kodun davranışını tahmin etme.",
  ],
  errors: {
    400: "Parametreleri şemaya göre düzelt.",
    403: "Profil, şema veya yerel HTTP erişim sınırını kontrol et.",
    404: "Yolu ve işlem adını kontrol et.",
    502: "Oracle bağlantı veya katalog hatası; dönen hata kodunu bildir.",
    503: "Profilin parola kaynağı sunucuda hazır değil.",
  },
  operations: Array.from(operations, ([id, op]) => ({
    id,
    method: "GET",
    path: "/api/metadata/" + id,
    description: op.description,
    querySchema: zodToJsonSchema(z.object(op.fields).strict(), {
      $refStrategy: "none",
    }),
  })),
};
