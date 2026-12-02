package com.dbmetadata;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import java.nio.file.*;
import java.util.*;

@Component
public class ProfileStore {
    public record Profile(String user, String connectString, String configDir, List<String> schemas,
                          String passwordEnv, String encryptedPassword, String protectedPassword) { }
    private final Path file;
    private final ObjectMapper mapper;
    private final SecretStore secrets;
    public ProfileStore(@Value("${metadata.profiles}") String file, @Value("${metadata.secret-key:}") String key, ObjectMapper mapper) {
        this.file = Path.of(file).toAbsolutePath().normalize(); this.mapper = mapper;
        this.secrets = new SecretStore(this.file, key);
    }
    public synchronized Map<String, Profile> all() {
        try {
            if (!Files.exists(file)) return new LinkedHashMap<>();
            String json = Files.readString(file).replaceFirst("^\\uFEFF", "");
            Map<String, Profile> profiles = mapper.readValue(json, new TypeReference<LinkedHashMap<String, Profile>>() {});
            if (profiles == null) throw new IllegalArgumentException();
            profiles.forEach((alias, p) -> { validateAlias(alias); validate(p); });
            return profiles;
        } catch (Exception e) { throw new ApiException(503, "Profil dosyası okunamadı. Dosyanın biçimini ve izinlerini kontrol edin."); }
    }
    public List<Map<String, Object>> list() {
        return all().entrySet().stream().map(e -> Map.<String,Object>of("profile", e.getKey(), "schemas", e.getValue().schemas())).toList();
    }
    public Profile get(String alias) {
        Profile p = all().get(alias);
        if (p == null) throw new ApiException(404, "Profil bulunamadı.");
        return p;
    }
    public String password(Profile p) {
        if (p.encryptedPassword() != null) return secrets.decrypt(p.encryptedPassword());
        if (p.protectedPassword() != null) throw new ApiException(503,
            "Eski Windows DPAPI parolası Java sürümüne aktarılamaz. Profili yeniden oluşturun veya passwordEnv kullanın.");
        String value = p.passwordEnv() == null ? null : System.getenv(p.passwordEnv());
        if (value == null || value.isEmpty()) throw new ApiException(503, "Profilin parola ortam değişkeni tanımlı değil.");
        return value;
    }
    public static String required(Map<String, ?> body, String field) {
        if (!(body.get(field) instanceof String s) || s.isBlank() || s.length() > 4096)
            throw new ApiException(400, "Geçersiz alan: " + field);
        return field.equals("password") ? s : s.trim();
    }
    public static void validateAlias(String alias) {
        if (alias == null || !alias.matches("[A-Za-z0-9_-]{1,128}")) throw new ApiException(400, "Geçersiz profil adı.");
    }
    static void validate(Profile p) {
        if (p == null || p.user() == null || p.user().isBlank() || p.connectString() == null || p.connectString().isBlank()
            || p.schemas() == null || p.schemas().isEmpty() || p.schemas().size() > 100
            || p.schemas().stream().anyMatch(s -> s == null || s.isBlank() || s.length() > 128))
            throw new ApiException(400, "Bağlantı alanlarını ve şemaları kontrol edin.");
        if (p.passwordEnv() != null && !p.passwordEnv().matches("[A-Za-z_][A-Za-z0-9_]*"))
            throw new ApiException(400, "Geçersiz parola ortam değişkeni.");
        if (java.util.stream.Stream.of(p.passwordEnv(), p.encryptedPassword(), p.protectedPassword()).filter(Objects::nonNull).count() != 1)
            throw new ApiException(400, "Tek bir parola yöntemi seçin.");
    }
    public Profile draft(Map<String, Object> body) {
        if (!Set.of("profile", "user", "connectString", "configDir", "schemas", "password", "passwordEnv").containsAll(body.keySet()))
            throw new ApiException(400, "Bilinmeyen bağlantı alanı.");
        if (!(body.get("schemas") instanceof List<?> raw) || raw.stream().anyMatch(s -> !(s instanceof String)))
            throw new ApiException(400, "Şema listesi gerekli.");
        List<String> schemas = raw.stream().map(s -> ((String)s).trim()).distinct().toList();
        if (body.containsKey("password") == body.containsKey("passwordEnv")) throw new ApiException(400, "Tek bir parola yöntemi seçin.");
        Profile p = new Profile(required(body, "user"), required(body, "connectString"),
            body.containsKey("configDir") ? required(body, "configDir") : null, schemas,
            body.containsKey("passwordEnv") ? required(body, "passwordEnv") : null,
            body.containsKey("password") ? secrets.encrypt(required(body, "password")) : null, null);
        validate(p); return p;
    }
    public synchronized void save(String alias, Profile profile) {
        validateAlias(alias); validate(profile);
        mutate(profiles -> {
            if (profiles.containsKey(alias)) throw new ApiException(409, "Profil adı kullanımda.");
            profiles.put(alias, profile);
        });
    }
    public synchronized void delete(String alias) {
        validateAlias(alias);
        mutate(profiles -> { if (profiles.remove(alias) == null) throw new ApiException(404, "Profil bulunamadı."); });
    }
    private void mutate(java.util.function.Consumer<Map<String, Profile>> update) {
        Path lock = file.resolveSibling(file.getFileName() + ".lock");
        Path temp = null; boolean locked = false;
        try {
            Files.createDirectories(file.getParent()); Files.createFile(lock); locked = true;
            Map<String, Profile> profiles = all(); update.accept(profiles);
            temp = Files.createTempFile(file.getParent(), "profiles-", ".tmp"); SecretStore.secure(temp);
            mapper.writerWithDefaultPrettyPrinter().writeValue(temp.toFile(), profiles);
            try { Files.move(temp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING); }
            catch (AtomicMoveNotSupportedException e) { Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING); }
        } catch (FileAlreadyExistsException e) { throw new ApiException(409, "Profil dosyasını başka bir işlem güncelliyor."); }
        catch (java.io.IOException e) { throw new ApiException(503, "Profil dosyası kaydedilemedi."); }
        finally {
            try { if (temp != null) Files.deleteIfExists(temp); if (locked) Files.deleteIfExists(lock); }
            catch (java.io.IOException ignored) { }
        }
    }
}
