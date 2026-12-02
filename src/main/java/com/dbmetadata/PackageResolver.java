package com.dbmetadata;

import java.sql.SQLException;
import java.util.*;

final class PackageResolver {
    private static final String LOOKUP = """
        SELECT DISTINCT 'PACKAGE' AS kind,owner AS target_owner,object_name AS target_name,NULL AS db_link
        FROM sys.all_objects WHERE owner=:owner AND object_name=:obj AND object_type IN ('PACKAGE','PACKAGE BODY')
        UNION ALL SELECT 'SYNONYM',table_owner,table_name,db_link FROM sys.all_synonyms WHERE owner=:owner AND synonym_name=:obj
        """;
    static Map<String,Object> resolve(OracleAccess.Session s,List<String> schemas,String object,String owner) throws SQLException {
        var targets=new LinkedHashMap<List<String>,Map<String,Object>>();
        var cache=new HashMap<List<String>,List<Map<String,Object>>>();
        var unresolved=new ArrayList<Map<String,Object>>();
        for(String start:new LinkedHashSet<>(owner==null ? schemas : List.of(owner))) {
            String currentOwner=start,currentObject=object;
            var visited=new HashSet<List<String>>(); var via=new ArrayList<Map<String,Object>>();
            while(true) {
                List<String> key=List.of(currentOwner,currentObject); String reason=null;
                if(!schemas.contains(currentOwner)) reason="outside_profile";
                else if(!visited.add(key)) reason="synonym_cycle";
                else if(visited.size()>100) reason="synonym_depth_limit";
                if(reason!=null) { unresolved.add(stop(currentOwner,currentObject,via,reason)); break; }
                if(!cache.containsKey(key)) cache.put(key,s.query(LOOKUP,Map.of("owner",currentOwner,"obj",currentObject)));
                var rows=cache.get(key);
                if(rows.isEmpty()) {
                    if(!via.isEmpty()) unresolved.add(stop(currentOwner,currentObject,via,"target_not_visible_as_package"));
                    break;
                }
                var row=rows.stream().filter(r -> "PACKAGE".equals(r.get("KIND"))).findFirst().orElse(rows.get(0));
                if("PACKAGE".equals(row.get("KIND"))) {
                    Map<String,Object> target=targets.get(key);
                    if(target==null) {
                        target=new LinkedHashMap<>(); target.put("owner",currentOwner); target.put("object",currentObject);
                        target.put("matchedNames",new ArrayList<Map<String,Object>>()); targets.put(key,target);
                    }
                    @SuppressWarnings("unchecked") var names=(List<Map<String,Object>>)target.get("matchedNames");
                    names.add(Map.of("owner",start,"object",object)); break;
                }
                via.add(Map.of("owner",currentOwner,"object",currentObject));
                currentOwner=(String)row.get("TARGET_OWNER"); currentObject=(String)row.get("TARGET_NAME");
                if(row.get("DB_LINK")!=null) {
                    var failure=stop(currentOwner,currentObject,via,"remote_target"); failure.put("dbLink",row.get("DB_LINK")); unresolved.add(failure); break;
                }
            }
        }
        String status=targets.size()==1 && unresolved.isEmpty() ? "resolved" : !targets.isEmpty() ? "choose_target" : !unresolved.isEmpty() ? "unresolved" : "not_found";
        return Map.of("status",status,"candidates",new ArrayList<>(targets.values()),"unresolved",unresolved);
    }
    private static Map<String,Object> stop(String owner,String object,List<Map<String,Object>> via,String reason) {
        var out=new LinkedHashMap<String,Object>(); out.put("owner",owner); out.put("object",object); out.put("via",List.copyOf(via)); out.put("reason",reason); return out;
    }
}
