package com.dbmetadata;

import org.junit.jupiter.api.Test;
import java.sql.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class OracleAccessTests {
    @Test void jdbcUsesReadOnlyTransactionBindsAndAlwaysClosesResources() throws Exception {
        ProfileStore store=mock(ProfileStore.class);
        var profile=new ProfileStore.Profile("reader","APP","C:/tns",List.of("APP"),"PASS",null,null);
        when(store.password(profile)).thenReturn("secret");
        Connection connection=mock(Connection.class); Statement tx=mock(Statement.class);
        PreparedStatement statement=mock(PreparedStatement.class); ResultSet rows=mock(ResultSet.class);
        ResultSetMetaData meta=mock(ResultSetMetaData.class);
        when(connection.createStatement()).thenReturn(tx);
        when(connection.prepareStatement(anyString())).thenReturn(statement);
        when(statement.executeQuery()).thenReturn(rows); when(rows.getMetaData()).thenReturn(meta);
        when(meta.getColumnCount()).thenReturn(1); when(meta.getColumnLabel(1)).thenReturn("OBJECT_NAME");
        when(rows.next()).thenReturn(true,false); when(rows.getObject(1)).thenReturn("PKG");
        try(var driver=mockStatic(DriverManager.class)) {
            driver.when(() -> DriverManager.getConnection(eq("jdbc:oracle:thin:@APP"),any(Properties.class))).thenReturn(connection);
            var result=new OracleAccess(store).with(profile,s -> s.query("SELECT object_name FROM sys.all_objects WHERE owner=:owner AND object_name=:obj OR owner=:owner",
                Map.of("owner","APP","obj","x' OR 1=1")));
            assertEquals("PKG",result.get(0).get("OBJECT_NAME"));
            verify(connection).setAutoCommit(false); verify(tx).execute("SET TRANSACTION READ ONLY");
            verify(connection).prepareStatement("SELECT object_name FROM sys.all_objects WHERE owner=? AND object_name=? OR owner=?");
            verify(statement).setObject(1,"APP"); verify(statement).setObject(2,"x' OR 1=1"); verify(statement).setObject(3,"APP");
            verify(connection).rollback(); verify(connection).close(); verify(statement).close(); verify(rows).close();
        }
    }
    @Test void oracleErrorsDoNotExposeConnectionDetailsOrPasswords() throws Exception {
        ProfileStore store=mock(ProfileStore.class);
        var profile=new ProfileStore.Profile("reader","APP",null,List.of("APP"),"PASS",null,null);
        when(store.password(profile)).thenReturn("secret");
        SQLException failure=new SQLException("host=private password=secret","42000",12154);
        try(var driver=mockStatic(DriverManager.class)) {
            driver.when(() -> DriverManager.getConnection(anyString(),any(Properties.class)))
                .thenThrow(failure);
            var error=assertThrows(ApiException.class,() -> new OracleAccess(store).test(profile));
            assertEquals(502,error.status); assertTrue(error.getMessage().contains("ORA-12154"));
            assertFalse(error.getMessage().contains("private")); assertFalse(error.getMessage().contains("secret"));
        }
    }
}
