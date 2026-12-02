package com.dbmetadata;

import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class RoutineSourceTests {
    static List<Map<String,Object>> rows(String type,String text) {
        String[] lines=text.split("\n"); var out=new ArrayList<Map<String,Object>>();
        for(int i=0;i<lines.length;i++) out.add(Map.of("TYPE",type,"LINE",i+1,"TEXT",lines[i])); return out;
    }
    static Map<String,Object> args(String routine) { return new HashMap<>(Map.of("routine",routine,"offset",0,"lineCount",500)); }
    @Test void defaultArgumentsMatchBodyAndNestedMembersStayWithinOuterRoutine() {
        var data=rows("PACKAGE","package p is\nprocedure run(x number default 1);\nend;");
        data.addAll(rows("PACKAGE BODY","package body p is\nprocedure run(x number) is\nprocedure nested is begin null; end;\nbegin\nif x=1 then null; end if;\ncase x when 2 then null; end case;\n"+
            "null; -- end run;\n".repeat(500)+"dbms_output.put_line(q'[end run;]');\nend run; procedure other is begin null; end;\nend;"));
        var first=RoutineSource.page(data,args("RUN")); assertEquals("found",first.get("status"));
        assertEquals(500,((List<?>)first.get("lines")).size()); assertEquals(500,first.get("nextOffset"));
        var nextArgs=args("RUN"); nextArgs.put("signature",first.get("signature")); nextArgs.put("offset",500);
        var next=RoutineSource.page(data,nextArgs); assertNull(next.get("nextOffset"));
        @SuppressWarnings("unchecked") var lines=(List<Map<String,Object>>)next.get("lines");
        assertEquals("end run;",lines.get(lines.size()-1).get("TEXT"));
        assertEquals("no_confirmed_match",RoutineSource.page(data,args("NESTED")).get("status"));
    }
    @Test void overloadsWrappedAndUncertainBoundariesAreReported() {
        var data=rows("PACKAGE BODY","package body p is procedure run(x number) is begin null; end; procedure run(x varchar2) is begin null; end; end;");
        var choices=RoutineSource.page(data,args("RUN")); assertEquals("select_signature",choices.get("status")); assertEquals(2,choices.get("optionCount"));
        var wrapped=RoutineSource.page(rows("PACKAGE BODY","package body p wrapped\nabc"),args("RUN"));
        assertEquals("wrapped",((Map<?,?>)wrapped.get("sections")).get("PACKAGE BODY"));
        var uncertain=RoutineSource.page(rows("PACKAGE BODY","package body p is procedure run is begin null;"),args("RUN"));
        assertEquals("boundary_unknown",((Map<?,?>)uncertain.get("sections")).get("PACKAGE BODY"));
    }
}
