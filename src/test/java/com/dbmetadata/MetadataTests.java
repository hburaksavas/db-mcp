package com.dbmetadata;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.nio.file.*;
import java.util.*;
import java.sql.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class MetadataTests {
    @TempDir Path dir;
    ProfileStore store;
    OracleAccess oracle;
    OracleAccess.Session session;
    CatalogService catalog;
    MockMvc mvc;
    final ObjectMapper mapper=new ObjectMapper();
    @BeforeEach void init() throws Exception {
        store=new ProfileStore(dir.resolve("profiles.json").toString(),"",mapper);
        store.save("test",new ProfileStore.Profile("reader","host:1521/service",null,List.of("APP","CORE"),"ORACLE_TEST_PASSWORD",null,null));
        oracle=mock(OracleAccess.class); session=mock(OracleAccess.Session.class);
        when(oracle.with(any(),any())).thenAnswer(inv -> ((OracleAccess.Work<?>)inv.getArgument(1)).run(session));
        when(session.query(anyString(),anyMap())).thenReturn(List.of());
        catalog=new CatalogService(store,oracle,mapper);
        mvc=MockMvcBuilders.standaloneSetup(new ApiController(store,oracle,catalog)).setControllerAdvice(new ApiErrors()).addFilters(new LocalRequestFilter()).build();
    }
    @Test void guideContainsEveryOperationAndNoMcp() throws Exception {
        mvc.perform(get("/api/guide").header("Host","localhost:3000"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.transport").value("HTTP"))
            .andExpect(jsonPath("$.operations.length()").value(14));
        assertEquals(catalog.operations.size(),((List<?>)catalog.guide().get("operations")).size());
        assertFalse(mapper.writeValueAsString(catalog.guide()).contains("mcp"));
    }
    @Test void secretsNeverAppearInProfileApiAndAreEncryptedAtRest() throws Exception {
        mvc.perform(post("/api/profiles").header("Host","localhost:3000").contentType("application/json")
            .content("""
                {"profile":"dev","user":"reader","connectString":"APP_DEV","configDir":"C:/tns","schemas":["APP"],"password":"top-secret"}
                """)) .andExpect(status().isCreated());
        String disk=Files.readString(dir.resolve("profiles.json")); assertFalse(disk.contains("top-secret"));
        assertEquals("top-secret",store.password(store.get("dev")));
        mvc.perform(get("/api/profiles").header("Host","localhost:3000"))
            .andExpect(status().isOk()).andExpect(jsonPath("$[0].passwordEnv").doesNotExist())
            .andExpect(jsonPath("$[1].encryptedPassword").doesNotExist());
        assertThrows(ApiException.class,() -> store.save("dev",store.get("dev")));
        store.delete("dev"); assertThrows(ApiException.class,() -> store.get("dev"));
    }
    @Test void legacyDpapiProfilesRequireExplicitMigrationWithoutOverwriting() throws Exception {
        var old=new ProfileStore.Profile("reader","APP",null,List.of("APP"),null,null,"legacy");
        store.save("old",old);
        assertTrue(assertThrows(ApiException.class,() -> store.password(store.get("old"))).getMessage().contains("DPAPI"));
        assertEquals("legacy",store.get("old").protectedPassword());
    }
    @Test void requestValidationRejectsSqlScopeBypassAndDuplicatesBeforeConnecting() throws Exception {
        for(String query:List.of("profile=test&owner=OTHER","profile=test&owner=APP&sql=select+*+from+APP.T","profile=test&owner=APP&offset=-1","profile=test&owner=APP&offset=999999999999")) {
            mvc.perform(get("/api/metadata/find_objects?"+query).header("Host","localhost:3000"))
                .andExpect(status().is(query.contains("OTHER")?403:400));
        }
        mvc.perform(get("/api/metadata/get_source?profile=test&owner=APP&object=P&type=PACKAGE&limit=20&lineCount=10").header("Host","localhost:3000"))
            .andExpect(status().isBadRequest());
        mvc.perform(get("/api/metadata/find_objects?profile=test&profile=other&owner=APP").header("Host","localhost:3000"))
            .andExpect(status().isBadRequest());
        mvc.perform(get("/api/metadata/execute_sql?profile=test&owner=APP").header("Host","localhost:3000"))
            .andExpect(status().isNotFound());
        verifyNoInteractions(oracle);
    }
    @Test void rejectsCrossOriginAndDnsRebinding() throws Exception {
        mvc.perform(get("/api/profiles").header("Host","evil.example:3000")).andExpect(status().isForbidden());
        mvc.perform(post("/api/profiles/test").header("Host","localhost:3000").header("Origin","https://evil.example").contentType("application/json").content("{\"profile\":\"test\"}"))
            .andExpect(status().isForbidden());
        mvc.perform(get("/api/profiles").header("Host","localhost:3000").header("Sec-Fetch-Site","cross-site")).andExpect(status().isForbidden());
        verifyNoInteractions(oracle);
    }
    @Test void literalNamesAreBoundAndPaginationIsStable() throws Exception {
        var rows=new ArrayList<Map<String,Object>>(); for(int i=0;i<101;i++) rows.add(Map.of("OBJECT_NAME","P"+i));
        when(session.query(anyString(),anyMap())).thenAnswer(inv -> {
            String sql=inv.getArgument(0); Map<String,Object> b=inv.getArgument(1);
            assertTrue(sql.contains("FROM sys.all_objects")); assertFalse(sql.contains("' OR 1=1"));
            assertEquals("' OR 1=1",b.get("term")); assertEquals(0,b.get("skip")); assertEquals(101,b.get("fetchCount"));
            return rows;
        });
        var result=catalog.run("find_objects",Map.of("profile","test","owner","APP","term","' OR 1=1"));
        assertEquals(100,((List<?>)result.get("rows")).size()); assertEquals(100,result.get("nextOffset"));
    }
    @Test void allFixedQueriesReadOnlyMetadataEvenForHostileObjectNames() throws Exception {
        for(var e:catalog.operations.entrySet()) {
            if(Set.of("get_package_source","get_routine_source","get_ddl").contains(e.getKey())) continue;
            Map<String,String> args=new HashMap<>(); args.put("profile","test"); args.put("owner","APP");
            e.getValue().fields().forEach((name,field) -> {
                if(field.required() && !args.containsKey(name)) args.put(name, !field.values().isEmpty()?field.values().get(0):"T; DELETE FROM T");
            });
            catalog.run(e.getKey(),args);
        }
        var sql=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(session,atLeastOnce()).query(sql.capture(),anyMap());
        for(String query:sql.getAllValues()) {
            assertFalse(query.contains("T; DELETE FROM T"));
            var tables=java.util.regex.Pattern.compile("(?i)(?:FROM|JOIN)\\s+([\\w.]+)").matcher(query);
            while(tables.find()) assertTrue(tables.group(1).startsWith("sys.all_") || tables.group(1).equals("sys.dual"),query);
        }
    }
    @Test void packageResolutionFollowsOnlyAllowedLocalSynonymsAndDetectsCycles() throws Exception {
        when(session.query(anyString(),anyMap())).thenAnswer(inv -> {
            Map<String,Object> b=inv.getArgument(1);
            if(b.get("obj").equals("ALIAS")) return List.of(Map.of("KIND","SYNONYM","TARGET_OWNER","CORE","TARGET_NAME","P"));
            return List.of(Map.of("KIND","PACKAGE","TARGET_OWNER",b.get("owner"),"TARGET_NAME","P"));
        });
        assertEquals("resolved",PackageResolver.resolve(session,List.of("APP","CORE"),"ALIAS","APP").get("status"));
        assertEquals("unresolved",PackageResolver.resolve(session,List.of("APP"),"ALIAS","APP").get("status"));
        doReturn(List.of(Map.of("KIND","SYNONYM","TARGET_OWNER","APP","TARGET_NAME","ALIAS"))).when(session).query(anyString(),anyMap());
        assertTrue(mapper.writeValueAsString(PackageResolver.resolve(session,List.of("APP"),"ALIAS",null)).contains("synonym_cycle"));
    }
    @Test void packageCursorDoesNotLoseBodyAndRejectsMalformedValues() throws Exception {
        when(session.query(contains("UNION ALL"),anyMap())).thenReturn(List.of(Map.of("KIND","PACKAGE","TARGET_OWNER","APP","TARGET_NAME","P")));
        when(session.query(contains("FETCH NEXT"),anyMap())).thenAnswer(inv -> {
            Map<String,Object> b=inv.getArgument(1); return b.get("kind").equals("PACKAGE")?List.of(Map.of("LINE",1,"TEXT","package p is end;")):List.of();
        });
        var result=catalog.run("get_package_source",Map.of("profile","test","owner","APP","object","P","lineCount","1"));
        assertEquals(Map.of("type","PACKAGE BODY","startLine",1),result.get("next"));
        assertThrows(ApiException.class,() -> catalog.run("get_package_source",Map.of("profile","test","owner","APP","object","P","cursor","{\"type\":\"PACKAGE\",\"startLine\":1.5}")));
    }
    @Test void independentAccessProbesKeepSuccessfulResults() throws Exception {
        when(session.query(contains("sys.all_source"),anyMap())).thenThrow(new SQLException("private connection info","42000",942));
        var result=catalog.run("check_metadata_access",Map.of("profile","test","owner","APP","object","P","type","PACKAGE"));
        String json=mapper.writeValueAsString(result); assertTrue(json.contains("query_failed")); assertTrue(json.contains("ORA-00942")); assertFalse(json.contains("private connection info"));
    }
    @Test void jdbcTnsDirectoryIsPerConnectionAndOnlyThinUrlsAllowed() {
        var p=new ProfileStore.Profile("reader"," APP ","C:/tns",List.of("APP"),"SECRET",null,null);
        assertEquals("jdbc:oracle:thin:@APP",OracleAccess.jdbcUrl(p.connectString()));
        assertEquals("C:/tns",OracleAccess.properties(p,"secret").getProperty("oracle.net.tns_admin"));
        assertEquals("jdbc:oracle:thin:@host:1521/service",OracleAccess.jdbcUrl("host:1521/service"));
        assertThrows(ApiException.class,() -> OracleAccess.jdbcUrl("jdbc:h2:mem:evil"));
    }
}
