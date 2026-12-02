package com.dbmetadata;

import org.springframework.http.*;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;
import java.util.*;

@RestController
@RequestMapping("/api")
public class ApiController {
    private final ProfileStore profiles;
    private final OracleAccess oracle;
    private final CatalogService catalog;
    public ApiController(ProfileStore profiles,OracleAccess oracle,CatalogService catalog) { this.profiles=profiles; this.oracle=oracle; this.catalog=catalog; }
    @GetMapping("/guide") public Map<String,Object> guide() { return catalog.guide(); }
    @GetMapping("/profiles") public List<Map<String,Object>> profiles() { return profiles.list(); }
    @PostMapping(value="/profiles",consumes=MediaType.APPLICATION_JSON_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String,Object> save(@RequestBody Map<String,Object> body) {
        String alias=ProfileStore.required(body,"profile"); ProfileStore.validateAlias(alias);
        var p=profiles.draft(body); profiles.save(alias,p); return Map.of("profile",alias,"schemas",p.schemas());
    }
    @DeleteMapping(value="/profiles",consumes=MediaType.APPLICATION_JSON_VALUE)
    public Map<String,Object> delete(@RequestBody Map<String,Object> body) {
        if(!body.keySet().equals(Set.of("profile"))) throw new ApiException(400,"Geçerli bir profil seçin.");
        String alias=ProfileStore.required(body,"profile"); profiles.delete(alias); return Map.of("profile",alias);
    }
    @PostMapping(value="/profiles/test",consumes=MediaType.APPLICATION_JSON_VALUE)
    public Map<String,Object> test(@RequestBody Map<String,Object> body) {
        var p=body.keySet().equals(Set.of("profile")) ? profiles.get(ProfileStore.required(body,"profile")) : profiles.draft(body);
        oracle.test(p); return Map.of("message","Oracle bağlantısı ve katalog sorgusu başarılı.");
    }
    static Map<String,String> params(MultiValueMap<String,String> query,Map<String,String> path) {
        var result=new LinkedHashMap<>(path);
        query.forEach((raw,values) -> {
            String key=raw.equals("limit") ? "lineCount" : raw;
            if(values.size()!=1 || result.containsKey(key)) throw new ApiException(400,"Tekrarlanan parametre: "+key);
            result.put(key,values.get(0));
        }); return result;
    }
    @GetMapping("/metadata/{operation}")
    public Map<String,Object> metadata(@PathVariable String operation,@RequestParam MultiValueMap<String,String> query) {
        return catalog.run(operation,params(query,Map.of()));
    }
    @GetMapping("/profiles/{profile}/packages/{object}")
    public Map<String,Object> source(@PathVariable String profile,@PathVariable String object,@RequestParam MultiValueMap<String,String> query) {
        return catalog.run("get_package_source",params(query,Map.of("profile",profile,"object",object)));
    }
    @GetMapping("/profiles/{profile}/packages/{object}/routines/{routine}")
    public Map<String,Object> routine(@PathVariable String profile,@PathVariable String object,@PathVariable String routine,@RequestParam MultiValueMap<String,String> query) {
        return catalog.run("get_routine_source",params(query,Map.of("profile",profile,"object",object,"routine",routine)));
    }
}
