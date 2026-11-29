package dev.tourist.member.internal.admin;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.regex.Pattern;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
class AdminWriteGuard extends OncePerRequestFilter {

    private static final Pattern EVENT = Pattern.compile("^/admin/events/[^/]+/?$");
    private static final Pattern BEARER = Pattern.compile("^Bearer ([^,\\s]+)$", Pattern.CASE_INSENSITIVE);
    private final AdminTokens tokens;

    AdminWriteGuard(AdminTokens tokens) {
        this.tokens = tokens;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        return !request.getMethod().equals("DELETE") || !EVENT.matcher(path).matches();
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        var headers = Collections.list(request.getHeaders("Authorization"));
        var bearer = BEARER.matcher(headers.size() == 1 ? headers.getFirst() : "");
        var role = bearer.matches() ? tokens.role(bearer.group(1)) : null;
        if (role == AdminRole.OWNER) {
            chain.doFilter(request, response);
            return;
        }
        response.setContentType("application/problem+json");
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setHeader("Cache-Control", "no-store");
        if (role == AdminRole.DEMO) {
            response.setStatus(403);
            response.getWriter().write("""
                    {"type":"about:blank","title":"Forbidden","status":403,"code":"DEMO_FORBIDDEN","detail":"공개 계정은 이 작업을 할 수 없어요."}
                    """);
        } else {
            response.setStatus(401);
            response.setHeader("WWW-Authenticate", "Bearer");
            response.getWriter().write("""
                    {"type":"about:blank","title":"Unauthorized","status":401,"code":"ADMIN_AUTH_REQUIRED"}
                    """);
        }
    }
}
