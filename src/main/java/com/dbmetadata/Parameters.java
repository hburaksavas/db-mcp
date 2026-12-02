package com.dbmetadata;

import java.util.*;

final class Parameters {
    record Field(String type, boolean required, Object defaultValue, int min, int max, List<String> values) {
        Map<String,Object> schema() {
            Map<String,Object> s = new LinkedHashMap<>(); s.put("type", type);
            if (defaultValue != null) s.put("default", defaultValue);
            if (type.equals("integer")) { s.put("minimum", min); s.put("maximum", max); }
            else if (type.equals("string")) { s.put("minLength", min); s.put("maxLength", max); }
            if (!values.isEmpty()) s.put("enum", values);
            return s;
        }
    }
    static Field name(boolean required) { return new Field("string", required, null, 1, 128, List.of()); }
    static Field text(int min, int max, String fallback) { return new Field("string", fallback == null, fallback, min, max, List.of()); }
    static Field integer(int min, int max, int fallback) { return new Field("integer", false, fallback, min, max, List.of()); }
    static Field choice(List<String> values, boolean required, String fallback) { return new Field("string", required, fallback, 1, 128, values); }
    static LinkedHashMap<String,Field> fields(Object... items) {
        var out = new LinkedHashMap<String,Field>();
        for (int i=0; i<items.length; i+=2) out.put((String)items[i], (Field)items[i+1]);
        return out;
    }
    static Map<String,Object> parse(Map<String,Field> fields, Map<String,String> input) {
        for (String key : input.keySet()) if (!fields.containsKey(key)) throw new ApiException(400, "Bilinmeyen parametre: " + key);
        Map<String,Object> result = new LinkedHashMap<>();
        fields.forEach((key, f) -> {
            String raw = input.get(key); Object value = raw;
            if (raw == null) {
                if (f.required()) throw new ApiException(400, "Gerekli parametre: " + key);
                value = f.defaultValue();
            } else if (f.type().equals("integer")) {
                try {
                    if (!raw.matches("[0-9]+")) throw new NumberFormatException();
                    int n = Integer.parseInt(raw);
                    if (n < f.min() || n > f.max()) throw new NumberFormatException();
                    value = n;
                } catch (NumberFormatException e) { throw new ApiException(400, "Geçersiz sayı: " + key); }
            } else if (raw.length() < f.min() || raw.length() > f.max() || (!f.values().isEmpty() && !f.values().contains(raw)))
                throw new ApiException(400, "Geçersiz parametre: " + key);
            result.put(key, value);
        });
        return result;
    }
    static Map<String,Object> schema(Map<String,Field> fields) {
        Map<String,Object> props = new LinkedHashMap<>(); fields.forEach((k,v) -> props.put(k,v.schema()));
        return Map.of("type", "object", "additionalProperties", false, "properties", props,
            "required", fields.entrySet().stream().filter(e -> e.getValue().required()).map(Map.Entry::getKey).toList());
    }
}
