package com.dbmetadata;

import java.nio.file.*;
import java.nio.file.attribute.*;
import java.security.SecureRandom;
import java.util.*;
import javax.crypto.Cipher;
import javax.crypto.spec.*;

final class SecretStore {
    private final Path keyFile;
    private final String configuredKey;
    SecretStore(Path profileFile, String configuredKey) {
        this.keyFile = profileFile.resolveSibling(profileFile.getFileName() + ".key");
        this.configuredKey = configuredKey;
    }
    static void secure(Path file) throws java.io.IOException {
        var posix = Files.getFileAttributeView(file, PosixFileAttributeView.class);
        if (posix != null) posix.setPermissions(PosixFilePermissions.fromString("rw-------"));
        else {
            var acl = Files.getFileAttributeView(file, AclFileAttributeView.class);
            if (acl == null) throw new java.io.IOException("Owner-only file permissions unavailable");
            acl.setAcl(List.of(AclEntry.newBuilder().setType(AclEntryType.ALLOW)
                .setPrincipal(Files.getOwner(file)).setPermissions(EnumSet.allOf(AclEntryPermission.class)).build()));
        }
    }
    private synchronized byte[] key() throws Exception {
        byte[] key;
        if (!configuredKey.isBlank()) key = Base64.getDecoder().decode(configuredKey);
        else {
            Files.createDirectories(keyFile.getParent());
            if (!Files.exists(keyFile)) {
                byte[] generated = new byte[32]; new SecureRandom().nextBytes(generated);
                Path temp = Files.createTempFile(keyFile.getParent(), "key-", ".tmp");
                try {
                    secure(temp);
                    Files.write(temp, Base64.getEncoder().encode(generated));
                    try { Files.move(temp, keyFile); } catch (FileAlreadyExistsException ignored) { }
                } finally { Files.deleteIfExists(temp); }
            }
            secure(keyFile);
            key = Base64.getDecoder().decode(Files.readAllBytes(keyFile));
        }
        if (key.length != 32) throw new IllegalArgumentException("AES key must be 32 bytes");
        return key;
    }
    String encrypt(String password) {
        try {
            byte[] iv = new byte[12]; new SecureRandom().nextBytes(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key(), "AES"), new GCMParameterSpec(128, iv));
            return "v1:" + Base64.getEncoder().encodeToString(iv) + ":" +
                Base64.getEncoder().encodeToString(cipher.doFinal(password.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (Exception e) { throw new ApiException(503, "Parola şifrelenemedi. Anahtar ve dosya izinlerini kontrol edin."); }
    }
    String decrypt(String value) {
        try {
            String[] parts = value.split(":");
            if (parts.length != 3 || !parts[0].equals("v1")) throw new IllegalArgumentException();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key(), "AES"),
                new GCMParameterSpec(128, Base64.getDecoder().decode(parts[1])));
            return new String(cipher.doFinal(Base64.getDecoder().decode(parts[2])), java.nio.charset.StandardCharsets.UTF_8);
        } catch (Exception e) { throw new ApiException(503, "Parola çözülemedi. Profilin şifreleme anahtarını kontrol edin."); }
    }
}
