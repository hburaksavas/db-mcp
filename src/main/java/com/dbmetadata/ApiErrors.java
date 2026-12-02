package com.dbmetadata;

import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.resource.NoResourceFoundException;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import java.util.Map;

@RestControllerAdvice
public class ApiErrors {
    @ExceptionHandler(ApiException.class) ResponseEntity<?> api(ApiException e) { return ResponseEntity.status(e.status).body(Map.of("error",e.getMessage())); }
    @ExceptionHandler(HttpMessageNotReadableException.class) ResponseEntity<?> input(Exception e) { return ResponseEntity.badRequest().body(Map.of("error","Geçersiz JSON gövdesi.")); }
    @ExceptionHandler(NoResourceFoundException.class) ResponseEntity<?> missing(Exception e) { return ResponseEntity.status(404).body(Map.of("error","Adres bulunamadı.")); }
    @ExceptionHandler(HttpRequestMethodNotSupportedException.class) ResponseEntity<?> method(Exception e) { return ResponseEntity.status(405).body(Map.of("error","HTTP yöntemi desteklenmiyor.")); }
    @ExceptionHandler(HttpMediaTypeNotSupportedException.class) ResponseEntity<?> media(Exception e) { return ResponseEntity.status(415).body(Map.of("error","JSON içerik gerekli.")); }
    @ExceptionHandler(Exception.class) ResponseEntity<?> other(Exception e) { return ResponseEntity.internalServerError().body(Map.of("error","İstek işlenemedi.")); }
}
