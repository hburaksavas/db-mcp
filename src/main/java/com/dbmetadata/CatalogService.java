package com.dbmetadata;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import java.util.*;
import java.sql.SQLException;
import static com.dbmetadata.Parameters.*;

@Service
public class CatalogService {
    static final List<String> TYPES = List.of("TABLE", "VIEW", "MATERIALIZED VIEW", "PACKAGE", "PACKAGE BODY", "PROCEDURE", "FUNCTION", "TRIGGER", "TYPE", "TYPE BODY", "SYNONYM", "SEQUENCE", "INDEX");
    static final List<String> SOURCE_TYPES = List.of("PACKAGE", "PACKAGE BODY", "PROCEDURE", "FUNCTION", "TRIGGER", "TYPE", "TYPE BODY");
    record Operation(String description, Map<String,Field> fields, String sql) { }
    final Map<String,Operation> operations = new LinkedHashMap<>();
    final Map<String,String> sections;
    private final ProfileStore profiles;
    private final OracleAccess oracle;
    private final ObjectMapper mapper;
    public CatalogService(ProfileStore profiles, OracleAccess oracle, ObjectMapper mapper) throws java.io.IOException {
        this.profiles = profiles; this.oracle = oracle; this.mapper = mapper;
        try (var in = getClass().getResourceAsStream("/catalog-sections.json")) {
            sections = mapper.readValue(in, new TypeReference<LinkedHashMap<String,String>>() {});
        }
        sections.put("objects", "SELECT object_name,object_type,status,created,last_ddl_time FROM sys.all_objects WHERE owner=:owner AND object_name=:obj ORDER BY object_type");
        sections.put("views", "SELECT view_name,text_length,read_only FROM sys.all_views WHERE owner=:owner AND view_name=:obj ORDER BY view_name");
        sections.put("sequences", "SELECT sequence_name,min_value,max_value,increment_by,cycle_flag,order_flag,cache_size FROM sys.all_sequences WHERE sequence_owner=:owner AND sequence_name=:obj ORDER BY sequence_name");
        sections.put("index_details", "SELECT index_name,index_type,uniqueness,status,partitioned FROM sys.all_indexes WHERE table_owner=:owner AND table_name=:obj ORDER BY index_name");
        sections.put("partitions", "SELECT partition_name,partition_position,tablespace_name FROM sys.all_tab_partitions WHERE table_owner=:owner AND table_name=:obj ORDER BY partition_position");
        sections.put("grants", "SELECT grantor,grantee,privilege,grantable FROM sys.all_tab_privs WHERE table_schema=:owner AND table_name=:obj ORDER BY grantee,privilege");
        sections.put("types", "SELECT type_name,typecode,attributes,methods,predefined,incomplete,final,instantiable FROM sys.all_types WHERE owner=:owner AND type_name=:obj ORDER BY type_name");
        sections.put("type_attributes", "SELECT attr_name,attr_type_owner,attr_type_name,length,precision,scale,attr_no FROM sys.all_type_attrs WHERE owner=:owner AND type_name=:obj ORDER BY attr_no");
        sections.put("materialized_views", "SELECT mview_name,refresh_mode,refresh_method,build_mode,fast_refreshable FROM sys.all_mviews WHERE owner=:owner AND mview_name=:obj ORDER BY mview_name");
        register("find_objects", "Find visible objects by literal partial name and validity.", false,
            fields("term", text(0,128,""), "status", choice(List.of("VALID","INVALID"),false,null), "type", choice(TYPES,false,null)),
            "SELECT object_name,object_type,status FROM sys.all_objects WHERE owner=:owner AND (:status IS NULL OR status=:status) AND (:kind IS NULL OR object_type=:kind) AND (:term IS NULL OR instr(upper(object_name),upper(:term))>0) ORDER BY object_name,object_type");
        register("search_source", "Search literal text in PL/SQL source; returns line numbers and short excerpts.", false,
            fields("term",text(1,256,null),"object",name(false),"type",choice(SOURCE_TYPES,false,null)), """
            SELECT name,type,line,instr(upper(text),upper(:term)) AS match_column,
            greatest(1,instr(upper(text),upper(:term))-120) AS excerpt_start,
            substr(text,greatest(1,instr(upper(text),upper(:term))-120),2000) AS excerpt
            FROM sys.all_source WHERE owner=:owner AND (:obj IS NULL OR name=:obj)
            AND (:kind IS NULL OR type=:kind) AND instr(upper(text),upper(:term))>0 ORDER BY name,type,line
            """);
        register("get_source", "Read numbered source lines. Continue with nextOffset and the same startLine/lineCount.", true,
            fields("type",choice(SOURCE_TYPES,true,null),"startLine",integer(1,Integer.MAX_VALUE,1),"lineCount",integer(1,100,100)),
            "SELECT line,text FROM sys.all_source WHERE owner=:owner AND name=:obj AND type=:kind AND line>=:startLine ORDER BY line");
        register("find_comments", "Search table and column descriptions.", false, fields("term",text(1,256,null)), """
            SELECT table_name,column_name,comments FROM (
              SELECT table_name,column_name,comments FROM sys.all_col_comments WHERE owner=:owner
              UNION ALL SELECT table_name,NULL,comments FROM sys.all_tab_comments WHERE owner=:owner)
            WHERE instr(upper(comments),upper(:term))>0 ORDER BY table_name,column_name
            """);
        register("describe_object", "Read one metadata section for an object. No application table rows are read.", true,
            fields("section",choice(new ArrayList<>(sections.keySet()),true,null)), null);
        register("dependencies", "Direct dependencies between objects in allowed schemas. Repeat per object to trace a chain.", true,
            fields("type",choice(TYPES,true,null),"direction",choice(List.of("uses","used_by"),true,null)), null);
        register("foreign_keys", "Incoming or outgoing foreign key columns in allowed schemas.", true,
            fields("direction",choice(List.of("incoming","outgoing"),true,null)), null);
        register("find_scheduler_jobs", "Visible job definitions and program actions; jobs are never executed.", false, fields("term",text(0,256,"")), null);
        register("find_identifiers", "PL/Scope identifiers and call sites. Requires compiler-collected metadata.", false,
            fields("object",name(false),"type",choice(SOURCE_TYPES,false,null),"identifier",name(false),
                "signature",new Field("string",false,null,32,32,List.of()),"usage",choice(List.of("CALL","DECLARATION","DEFINITION","REFERENCE","ASSIGNMENT"),false,null)), """
            SELECT object_name,object_type,name,type,signature,usage,line,col,usage_id,usage_context_id
            FROM sys.all_identifiers WHERE owner=:owner AND (:obj IS NULL OR object_name=:obj)
            AND (:kind IS NULL OR object_type=:kind) AND (:identifier IS NULL OR name=:identifier)
            AND (:signature IS NULL OR upper(signature)=upper(:signature)) AND (:usage IS NULL OR usage=:usage)
            ORDER BY object_name,object_type,line,col,usage_id
            """);
        register("get_ddl", "Read creation DDL in chunks of 1000 characters. DDL is returned as text and never executed.", true, fields("type",choice(TYPES,true,null)), null);
        register("check_metadata_access", "Probe object, source, dependencies and DDL independently; empty results may mean hidden or absent.", true, fields("type",choice(TYPES,true,null)), null);
        register("schema_overview", "Object counts by type and validity for an allowed schema.", false, fields(),
            "SELECT object_type,status,count(*) AS object_count FROM sys.all_objects WHERE owner=:owner GROUP BY object_type,status ORDER BY object_type,status");
        register("get_package_source", "Resolve package or local synonym in allowed schemas; read specification then body with a cursor.", true,
            fields("part",choice(List.of("both","spec","body"),false,"both"),"cursor",text(2,1024,""),"lineCount",integer(1,100,100)), null);
        register("get_routine_source", "Read one package member; overloads require a signature choice. Uncertain boundaries are reported explicitly.", true,
            fields("routine",name(true),"signature",new Field("string",false,null,64,64,List.of()),"lineCount",integer(1,500,500)), null);
        for (String id : List.of("get_package_source","get_routine_source")) operations.get(id).fields().put("owner",name(false));
    }
    private void register(String id, String description, boolean object, Map<String,Field> extra, String sql) {
        var f = fields("profile",name(true),"owner",name(true));
        if (object) f.put("object",name(true));
        f.putAll(extra); f.put("offset",integer(0,Integer.MAX_VALUE-1001,0));
        operations.put(id,new Operation(description,f,sql));
    }
    public Map<String,Object> guide() {
        var list = new ArrayList<Map<String,Object>>();
        operations.forEach((id,op) -> list.add(Map.of("name",id,"method","GET","path","/api/metadata/"+id,
            "description",op.description(),"parameters",Parameters.schema(op.fields()))));
        return Map.of("name","Oracle Metadata API","version","1.0","transport","HTTP",
            "profiles","/api/profiles","operations",list,
            "rules",List.of("Only fixed Oracle metadata queries are available. No SQL endpoint, table data, DML or procedure execution.",
                "Select a profile and an allowed schema; names use exact Oracle dictionary casing.",
                "Empty metadata results may mean missing privileges, absent objects, or missing PL/Scope collection.",
                "Paged operations return nextOffset; repeat with the same filters. Package source returns next as cursor JSON until null.",
                "Choose a routine signature when select_signature is returned. Wrapped or uncertain source cannot be reliably extracted.",
                "Dynamic SQL and remote dependencies require separate review. Source code and DDL can contain literals and cross-schema names."),
            "aliases",Map.of("limit","lineCount"),
            "packagePaths",List.of("/api/profiles/{profile}/packages/{object}","/api/profiles/{profile}/packages/{object}/routines/{routine}"));
    }
    public Map<String,Object> run(String id, Map<String,String> input) {
        Operation op = operations.get(id);
        if (op == null) throw new ApiException(404,"Bilinmeyen metadata işlemi.");
        Map<String,Object> args = Parameters.parse(op.fields(),input);
        if (args.get("signature") != null && !args.get("signature").toString().matches(id.equals("get_routine_source") ? "[a-fA-F0-9]{64}" : "[a-fA-F0-9]{32}"))
            throw new ApiException(400,"Geçersiz signature.");
        ProfileStore.Profile p = profiles.get((String)args.get("profile"));
        if (args.get("owner") != null && !p.schemas().contains(args.get("owner"))) throw new ApiException(403,"Şema profil kapsamı dışında.");
        return oracle.with(p, session -> {
            Map<String,Object> result = new LinkedHashMap<>();
            for (String key : List.of("profile","owner","object")) if (args.get(key) != null) result.put(key,args.get(key));
            result.putAll(execute(id,op,args,p,session)); return result;
        });
    }
    static Map<String,Object> binds(Object... pairs) {
        Map<String,Object> out = new HashMap<>();
        for (int i=0;i<pairs.length;i+=2) out.put((String)pairs[i],pairs[i+1]);
        return out;
    }
    static Map<String,Object> paged(OracleAccess.Session s, String sql, Map<String,Object> binds, int offset, int limit) throws SQLException {
        binds.put("skip",offset); binds.put("fetchCount",limit+1);
        var rows = s.query(sql + " OFFSET :skip ROWS FETCH NEXT :fetchCount ROWS ONLY", binds);
        var out = new LinkedHashMap<String,Object>(); out.put("rows",rows.subList(0,Math.min(limit,rows.size())));
        out.put("nextOffset",rows.size()>limit ? offset+limit : null); return out;
    }
    private Map<String,Object> execute(String id, Operation op, Map<String,Object> a, ProfileStore.Profile p, OracleAccess.Session s) throws SQLException {
        int offset = (int)a.get("offset"), limit = (int)a.getOrDefault("lineCount",100);
        var b = new HashMap<>(a); b.put("obj",a.get("object")); b.put("kind",a.get("type"));
        String sql = op.sql();
        if (id.equals("get_package_source") || id.equals("get_routine_source")) return packageSource(id,a,p,s);
        if (id.equals("describe_object")) sql=sections.get(a.get("section"));
        if (id.equals("get_ddl")) {
            b.put("kind",a.get("type").toString().replace(' ','_')); b.put("pos",offset+1);
            var rows=s.query("WITH d AS (SELECT sys.dbms_metadata.get_ddl(:kind,:obj,:owner) ddl FROM sys.dual) SELECT sys.dbms_lob.substr(ddl,1000,:pos) AS text,sys.dbms_lob.getlength(ddl) AS total_length FROM d",b);
            if (rows.isEmpty()) return Map.of("status","no_visible_rows");
            var row=rows.get(0); long total=((Number)row.get("TOTAL_LENGTH")).longValue();
            var out=new LinkedHashMap<String,Object>(); out.put("text",row.get("TEXT")); out.put("totalLength",total);
            out.put("nextOffset",offset+1000L<total ? offset+1000 : null); return out;
        }
        if (id.equals("check_metadata_access")) {
            var checks=new LinkedHashMap<String,Object>();
            checks.put("object",probe(s,"SELECT 1 FROM sys.all_objects WHERE owner=:owner AND object_name=:obj AND object_type=:kind AND ROWNUM=1",b));
            checks.put("source",SOURCE_TYPES.contains(a.get("type")) ? probe(s,"SELECT 1 FROM sys.all_source WHERE owner=:owner AND name=:obj AND type=:kind AND ROWNUM=1",b) : Map.of("status","not_applicable"));
            checks.put("dependencies",probe(s,"SELECT 1 FROM sys.all_dependencies WHERE owner=:owner AND name=:obj AND type=:kind AND ROWNUM=1",b));
            b.put("kind",a.get("type").toString().replace(' ','_'));
            checks.put("ddl",probe(s,"SELECT 1 FROM sys.dual WHERE sys.dbms_lob.getlength(sys.dbms_metadata.get_ddl(:kind,:obj,:owner))>0",b));
            return Map.of("type",a.get("type"),"checks",checks);
        }
        if (Set.of("dependencies","foreign_keys","find_scheduler_jobs").contains(id)) {
            String allowed = allowed(p.schemas(),b);
            if (id.equals("dependencies")) {
                String src=a.get("direction").equals("uses") ? "" : "referenced_", dst=src.isEmpty() ? "referenced_" : "";
                sql="SELECT DISTINCT "+dst+"owner AS owner,"+dst+"name AS name,"+dst+"type AS type FROM sys.all_dependencies WHERE "+src+"owner=:owner AND "+src+"name=:obj AND "+src+"type=:kind AND referenced_link_name IS NULL AND "+dst+"owner IN ("+allowed+") ORDER BY 1,2,3";
            } else if (id.equals("foreign_keys")) {
                String src=a.get("direction").equals("incoming") ? "parent" : "child", dst=src.equals("parent") ? "child" : "parent";
                sql="""
                    SELECT child.owner AS child_owner,child.table_name AS child_table,cc.column_name AS child_column,
                    child.constraint_name,parent.owner AS parent_owner,parent.table_name AS parent_table,pc.column_name AS parent_column
                    FROM sys.all_constraints child JOIN sys.all_constraints parent ON parent.owner=child.r_owner AND parent.constraint_name=child.r_constraint_name
                    JOIN sys.all_cons_columns cc ON cc.owner=child.owner AND cc.constraint_name=child.constraint_name
                    JOIN sys.all_cons_columns pc ON pc.owner=parent.owner AND pc.constraint_name=parent.constraint_name AND pc.position=cc.position
                    WHERE child.constraint_type='R' AND %s.owner=:owner AND %s.table_name=:obj AND %s.owner IN (%s)
                    ORDER BY child.owner,child.constraint_name,cc.position
                    """.formatted(src,src,dst,allowed);
            } else sql="""
                SELECT j.job_name,j.job_subname,j.enabled,j.state,j.job_type,j.job_action,j.program_owner,j.program_name,
                p.program_type,p.program_action,j.schedule_type,j.schedule_owner,j.schedule_name,j.repeat_interval,j.next_run_date
                FROM sys.all_scheduler_jobs j LEFT JOIN sys.all_scheduler_programs p
                ON p.owner=j.program_owner AND p.program_name=j.program_name AND p.owner IN (%s)
                WHERE j.owner=:owner AND (:term IS NULL OR instr(upper(j.job_name),upper(:term))>0
                OR instr(upper(j.job_action),upper(:term))>0 OR instr(upper(j.program_name),upper(:term))>0
                OR instr(upper(p.program_action),upper(:term))>0) ORDER BY j.job_name,j.job_subname
                """.formatted(allowed);
        }
        return paged(s,sql,b,offset,limit);
    }
    static String allowed(List<String> schemas, Map<String,Object> b) {
        List<String> names=new ArrayList<>();
        for(int i=0;i<schemas.size();i++) { names.add(":schema"+i); b.put("schema"+i,schemas.get(i)); }
        return String.join(",",names);
    }
    private Map<String,Object> probe(OracleAccess.Session s,String sql,Map<String,Object> b) {
        try { return Map.of("status",s.query(sql,b).isEmpty() ? "no_visible_rows" : "visible"); }
        catch(SQLException e) { return Map.of("status","query_failed","code","ORA-"+String.format("%05d",Math.abs(e.getErrorCode()))); }
    }
    private Map<String,Object> packageSource(String id,Map<String,Object> a,ProfileStore.Profile p,OracleAccess.Session s) throws SQLException {
        var resolution=PackageResolver.resolve(s,p.schemas(),(String)a.get("object"),(String)a.get("owner"));
        Map<String,Object> out=new LinkedHashMap<>(); out.put("resolution",resolution);
        if (!resolution.get("status").equals("resolved")) return out;
        @SuppressWarnings("unchecked") var targets=(List<Map<String,Object>>)resolution.get("candidates");
        var target=targets.get(0);
        var b=binds("owner",target.get("owner"),"obj",target.get("object"));
        if(id.equals("get_routine_source")) {
            var rows=s.query("SELECT type,line,text FROM sys.all_source WHERE owner=:owner AND name=:obj AND type IN ('PACKAGE','PACKAGE BODY') ORDER BY type,line",b);
            out.putAll(RoutineSource.page(rows,a)); return out;
        }
        List<String> types=switch((String)a.get("part")) { case "spec" -> List.of("PACKAGE"); case "body" -> List.of("PACKAGE BODY"); default -> List.of("PACKAGE","PACKAGE BODY"); };
        String cursorType=null; int startLine=1;
        if(!a.get("cursor").equals("")) {
            try {
                var cursor=mapper.readTree((String)a.get("cursor"));
                if(!cursor.isObject() || cursor.size()!=2 || !cursor.has("type") || !cursor.has("startLine") || !cursor.get("startLine").canConvertToInt()
                    || !cursor.get("startLine").isIntegralNumber() || cursor.get("startLine").asInt()<1) throw new IllegalArgumentException();
                cursorType=cursor.get("type").asText(); startLine=cursor.get("startLine").asInt();
                if(!types.contains(cursorType)) throw new IllegalArgumentException();
            } catch(Exception e) { throw new ApiException(400,"Geçersiz paket cursor değeri."); }
        }
        var parts=new ArrayList<Map<String,Object>>(); int remaining=(int)a.get("lineCount"); out.put("sections",parts); out.put("next",null);
        for(int i=cursorType==null ? 0 : types.indexOf(cursorType);i<types.size();i++) {
            String type=types.get(i); int first=type.equals(cursorType) ? startLine : 1;
            if(remaining==0) { out.put("next",Map.of("type",type,"startLine",first)); break; }
            b.put("kind",type); b.put("startLine",first); b.put("fetchCount",remaining+1);
            var rows=s.query("SELECT line,text FROM sys.all_source WHERE owner=:owner AND name=:obj AND type=:kind AND line>=:startLine ORDER BY line FETCH NEXT :fetchCount ROWS ONLY",b);
            var lines=rows.subList(0,Math.min(rows.size(),remaining)); var section=new LinkedHashMap<String,Object>();
            section.put("type",type); section.put("status",lines.isEmpty()?"no_visible_rows":"visible"); section.put("lines",lines);
            section.put("firstLine",lines.isEmpty()?null:lines.get(0).get("LINE")); section.put("lastLine",lines.isEmpty()?null:lines.get(lines.size()-1).get("LINE")); parts.add(section);
            if(rows.size()>remaining) { out.put("next",Map.of("type",type,"startLine",rows.get(remaining).get("LINE"))); break; }
            remaining-=lines.size();
        }
        return out;
    }
}
