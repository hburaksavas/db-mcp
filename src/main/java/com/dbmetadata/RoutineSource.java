package com.dbmetadata;

import java.util.*;
import java.util.regex.*;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;

final class RoutineSource {
    record Token(String key,int start,int end) { }
    record Member(String identity,String header,List<Map<String,Object>> source) { }
    record Scan(String status,List<Member> members) { }
    private static final Pattern TOKENS=Pattern.compile(
        "\\s+|--[^\\n]*|/\\*[\\s\\S]*?\\*/|(?:n?q)'([^\\s'])|N?'(?:''|[^'])*'|\"(?:\"\"|[^\"])*\"|[\\p{L}_$#][\\p{L}\\p{N}_$#]*|[^\\s]",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static List<Token> tokens(String text) {
        var out=new ArrayList<Token>(); var m=TOKENS.matcher(text); int index=0;
        while(index<text.length() && m.find(index)) {
            String raw=m.group(); int end=m.end();
            if(raw.isBlank() || raw.startsWith("--") || raw.startsWith("/*")) { index=end; continue; }
            if(m.group(1)!=null) {
                String open=m.group(1),close=switch(open) { case "[" -> "]"; case "{" -> "}"; case "(" -> ")"; case "<" -> ">"; default -> open; };
                int found=text.indexOf(close+"'",end); if(found<0) throw new IllegalArgumentException(); end=found+2;
            }
            out.add(new Token(raw.toUpperCase(Locale.ROOT),m.start(),end)); index=end;
        }
        return out;
    }
    private static class Parser {
        final String text,requested;
        final List<Token> ts;
        final List<Map<String,Object>> rows;
        final List<Integer> starts;
        final List<Member> members=new ArrayList<>();
        int nesting;
        Parser(String text,List<Map<String,Object>> rows,List<Integer> starts,String requested) {
            this.text=text; this.rows=rows; this.starts=starts; this.requested=requested; ts=tokens(text);
        }
        String key(int i) { return i<0 || i>=ts.size() ? "" : ts.get(i).key(); }
        boolean routine(int i) { return Set.of("PROCEDURE","FUNCTION").contains(key(i)); }
        int parse(int i,boolean top) {
            if(++nesting>100) throw new IllegalArgumentException();
            int begin=i;
            if(i+1>=ts.size()) throw new IllegalArgumentException();
            String rawName=text.substring(ts.get(i+1).start(),ts.get(i+1).end());
            String name=rawName.startsWith("\"") ? rawName.substring(1,rawName.length()-1).replace("\"\"","\"") : rawName.toUpperCase(Locale.ROOT);
            int depth=0; i+=2;
            for(;i<ts.size();i++) {
                String k=key(i); if(depth==0 && Set.of(";","AS","IS").contains(k)) break;
                if(k.equals("(")) depth++; if(k.equals(")")) depth--;
            }
            int headerEnd=i;
            if(!key(i).equals(";")) {
                for(i++;i<ts.size() && !key(i).equals("BEGIN");i++) {
                    if(routine(i)) i=parse(i,false);
                    else if(Set.of("END","EXTERNAL","LANGUAGE").contains(key(i))) throw new IllegalArgumentException();
                }
                int blocks=1;
                for(i++;i<ts.size();i++) {
                    String k=key(i);
                    if(routine(i)) { i=parse(i,false); continue; }
                    if(k.equals("BEGIN") || k.equals("CASE")) blocks++;
                    if(!k.equals("END")) continue;
                    if(Set.of("IF","LOOP").contains(key(i+1))) { i++; continue; }
                    if(key(i+1).equals("CASE")) i++;
                    if(--blocks!=0) continue;
                    i++; if(!key(i).equals(";") && key(i).equals(key(begin+1))) i++; break;
                }
            }
            if(!key(i).equals(";")) throw new IllegalArgumentException();
            if(top && name.equals(requested)) {
                int first=ts.get(begin).start(),last=ts.get(i).end(),lineIndex=0;
                while(lineIndex+1<starts.size() && starts.get(lineIndex+1)<=first) lineIndex++;
                var source=new ArrayList<Map<String,Object>>(); String[] lines=text.substring(first,last).split("\n",-1);
                for(int j=0;j<lines.length;j++) source.add(Map.of("LINE",rows.get(lineIndex+j).get("LINE"),"TEXT",lines[j]));
                var signature=new ArrayList<String>(); int level=0; boolean skip=false;
                for(int j=begin;j<headerEnd;j++) {
                    Token t=ts.get(j);
                    if(level==1 && (t.key().equals(",") || t.key().equals(")"))) skip=false;
                    if(level==1 && (t.key().equals("DEFAULT") || (t.key().equals(":") && key(j+1).equals("=")))) skip=true;
                    if(!skip) signature.add(t.key().startsWith("\"") ? text.substring(t.start(),t.end()) : t.key());
                    if(t.key().equals("(")) level++; if(t.key().equals(")")) level--;
                }
                String header=text.substring(first,ts.get(headerEnd-1).end()).replaceAll("\\s+"," ");
                members.add(new Member(String.join("\u001f",signature),header.substring(0,Math.min(512,header.length())),source));
            }
            nesting--; return i;
        }
    }
    private static Scan scan(List<Map<String,Object>> rows,String requested) {
        if(rows.isEmpty()) return new Scan("no_visible_rows",List.of());
        var starts=new ArrayList<Integer>(); var text=new StringBuilder();
        for(var row:rows) {
            if(!text.isEmpty()) text.append('\n'); starts.add(text.length());
            text.append(Objects.toString(row.get("TEXT"),"").replaceAll("[\\r\\n]+$",""));
        }
        try {
            var p=new Parser(text.toString(),rows,starts,requested);
            if(p.ts.stream().limit(10).anyMatch(t -> t.key().equals("WRAPPED"))) return new Scan("wrapped",List.of());
            if(p.ts.stream().anyMatch(t -> t.key().equals("$IF"))) throw new IllegalArgumentException();
            for(int i=0;i<p.ts.size();i++) {
                if(p.routine(i)) i=p.parse(i,true);
                else if(p.key(i).equals("BEGIN")) break;
            }
            return new Scan("visible",p.members);
        } catch(RuntimeException e) { return new Scan("boundary_unknown",List.of()); }
    }
    static Map<String,Object> page(List<Map<String,Object>> rows,Map<String,Object> args) {
        var statuses=new LinkedHashMap<String,Object>(); var choices=new LinkedHashMap<String,List<Map<String,Object>>>(); var headers=new HashMap<String,String>();
        for(String type:List.of("PACKAGE","PACKAGE BODY")) {
            var scan=scan(rows.stream().filter(r -> type.equals(r.get("TYPE"))).toList(),(String)args.get("routine"));
            statuses.put(type,scan.status());
            for(var member:scan.members()) {
                String id;
                try { id=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(member.identity().getBytes(StandardCharsets.UTF_8))); }
                catch(java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
                headers.putIfAbsent(id,member.header());
                choices.computeIfAbsent(id,ignored -> new ArrayList<>()).add(Map.of("type",type,"source",member.source()));
            }
        }
        if(choices.isEmpty()) return Map.of("status","no_confirmed_match","sections",statuses);
        String id=(String)args.get("signature"); if(id==null && choices.size()==1) id=choices.keySet().iterator().next();
        if(id==null || !choices.containsKey(id)) {
            var options=new ArrayList<Map<String,Object>>();
            choices.forEach((key,parts) -> options.add(Map.of("id",key,"header",headers.get(key),"parts",parts.stream().map(p -> p.get("type")).toList())));
            return Map.of("status","select_signature","options",options.subList(0,Math.min(100,options.size())),"optionCount",options.size(),"sections",statuses);
        }
        var all=new ArrayList<Map<String,Object>>();
        for(var part:choices.get(id)) {
            @SuppressWarnings("unchecked") var source=(List<Map<String,Object>>)part.get("source");
            for(var line:source) { var row=new LinkedHashMap<>(line); row.put("type",part.get("type")); all.add(row); }
        }
        int start=Math.min((int)args.get("offset"),all.size()),end=Math.min(start+(int)args.get("lineCount"),all.size());
        var out=new LinkedHashMap<String,Object>(); out.put("status","found"); out.put("signature",id); out.put("sections",statuses);
        out.put("totalLines",all.size()); out.put("lines",all.subList(start,end)); out.put("nextOffset",end<all.size()?end:null); return out;
    }
}
