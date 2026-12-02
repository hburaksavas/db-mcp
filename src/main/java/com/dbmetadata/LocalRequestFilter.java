package com.dbmetadata;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import java.io.IOException;

@Component
public class LocalRequestFilter extends OncePerRequestFilter {
    @Override protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,FilterChain chain) throws ServletException,IOException {
        response.setHeader("Cache-Control","no-store"); response.setHeader("X-Content-Type-Options","nosniff");
        response.setHeader("Content-Security-Policy","default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
        response.setHeader("Link","</api/guide>; rel=\"service-desc\"; type=\"application/json\"");
        String host=request.getHeader("Host"),origin=request.getHeader("Origin");
        if(host==null || !host.matches("(?i)(localhost|127\\.0\\.0\\.1)(:[0-9]+)?")
            || (origin!=null && !origin.equals("http://"+host)) || "cross-site".equals(request.getHeader("Sec-Fetch-Site"))) {
            reject(response,403,"Yalnızca yerel istekler kabul edilir."); return;
        }
        if(request.getContentLengthLong()>16384) { reject(response,413,"İstek gövdesi çok büyük."); return; }
        // Cover chunked requests too; profile payloads are intentionally small.
        HttpServletRequestWrapper wrapped=new HttpServletRequestWrapper(request) {
            @Override public ServletInputStream getInputStream() throws IOException {
                var input=super.getInputStream();
                return new ServletInputStream() {
                    int size;
                    @Override public int read() throws IOException {
                        int next=input.read(); if(next!=-1 && ++size>16384) throw new IOException("Body limit exceeded"); return next;
                    }
                    @Override public boolean isFinished() { return input.isFinished(); }
                    @Override public boolean isReady() { return input.isReady(); }
                    @Override public void setReadListener(ReadListener listener) { input.setReadListener(listener); }
                };
            }
        };
        chain.doFilter(wrapped,response);
    }
    private static void reject(HttpServletResponse response,int status,String message) throws IOException {
        response.setStatus(status); response.setContentType("application/json;charset=UTF-8"); response.getWriter().write("{\"error\":\""+message+"\"}");
    }
}
