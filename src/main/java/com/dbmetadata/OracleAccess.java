package com.dbmetadata;

import org.springframework.stereotype.Component;
import org.springframework.jdbc.core.namedparam.*;
import java.sql.*;
import java.util.*;

@Component
public class OracleAccess {
    private final ProfileStore profiles;
    public OracleAccess(ProfileStore profiles) { this.profiles = profiles; }
    static String jdbcUrl(String input) {
        String value = input.trim();
        if (value.startsWith("jdbc:")) {
            if (!value.startsWith("jdbc:oracle:thin:@")) throw new ApiException(400, "Yalnızca Oracle JDBC Thin adresi desteklenir.");
            return value;
        }
        return "jdbc:oracle:thin:@" + value;
    }
    static Properties properties(ProfileStore.Profile p, String password) {
        Properties props = new Properties();
        props.setProperty("user", p.user()); props.setProperty("password", password);
        String dir = p.configDir() == null ? System.getenv("TNS_ADMIN") : p.configDir();
        if (dir != null && !dir.isBlank()) props.setProperty("oracle.net.tns_admin", dir.trim());
        props.setProperty("oracle.net.CONNECT_TIMEOUT", "10000");
        props.setProperty("oracle.jdbc.ReadTimeout", "15000");
        return props;
    }
    @FunctionalInterface interface Work<T> { T run(Session session) throws SQLException; }
    <T> T with(ProfileStore.Profile profile, Work<T> work) {
        String url = jdbcUrl(profile.connectString());
        try (Connection connection = DriverManager.getConnection(url, properties(profile, profiles.password(profile)))) {
            connection.setAutoCommit(false);
            try {
                try (Statement statement = connection.createStatement()) {
                    statement.setQueryTimeout(15);
                    statement.execute("SET TRANSACTION READ ONLY");
                }
                return work.run(new Session(connection));
            } finally { connection.rollback(); }
        } catch (SQLException e) {
            throw new ApiException(502, "Oracle bağlantı veya metadata isteği başarısız (ORA-" + String.format("%05d", Math.abs(e.getErrorCode())) +
                "). Bağlantı adresini, TNS tanımını ve katalog yetkilerini kontrol edin.");
        }
    }
    static class Session {
        private final Connection connection;
        Session(Connection connection) { this.connection = connection; }
        List<Map<String,Object>> query(String sql, Map<String,?> binds) throws SQLException {
            var source = new MapSqlParameterSource(binds);
            var parsed = NamedParameterUtils.parseSqlStatement(sql);
            String prepared = NamedParameterUtils.substituteNamedParameters(parsed, source);
            Object[] values = NamedParameterUtils.buildValueArray(parsed, source, null);
            try (PreparedStatement statement = connection.prepareStatement(prepared)) {
                statement.setQueryTimeout(15); statement.setFetchSize(100);
                for (int i = 0; i < values.length; i++) {
                    Object value = values[i];
                    if (value == null) statement.setNull(i + 1, Types.VARCHAR);
                    else statement.setObject(i + 1, value);
                }
                try (ResultSet rs = statement.executeQuery()) {
                    List<Map<String,Object>> rows = new ArrayList<>();
                    ResultSetMetaData meta = rs.getMetaData();
                    while (rs.next()) {
                        Map<String,Object> row = new LinkedHashMap<>();
                        for (int i = 1; i <= meta.getColumnCount(); i++) {
                            Object value = rs.getObject(i);
                            if (value instanceof Clob clob) {
                                try { value = clob.getSubString(1, (int)Math.min(clob.length(), 1000000)); }
                                finally { clob.free(); }
                            } else if (value != null && !(value instanceof String || value instanceof Number || value instanceof Boolean))
                                value = rs.getString(i);
                            row.put(meta.getColumnLabel(i).toUpperCase(Locale.ROOT), value);
                        }
                        rows.add(row);
                    }
                    return rows;
                }
            }
        }
    }
    public void test(ProfileStore.Profile p) {
        with(p, s -> s.query("SELECT 1 FROM sys.all_objects WHERE owner=:owner AND ROWNUM=1", Map.of("owner", p.schemas().get(0))));
    }
}
