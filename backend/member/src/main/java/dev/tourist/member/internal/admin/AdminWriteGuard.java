package dev.tourist.member.internal.admin;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Set;
import java.util.regex.Pattern;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.UrlPathHelper;

@Component
class AdminWriteGuard extends OncePerRequestFilter {

    private static final Set<String> READ_METHODS = Set.of("GET", "HEAD", "OPTIONS");
    private static final Pattern DEMO_POST = Pattern.compile("^/admin/(?:support/conversations/[^/]+/messages|traffic/runs)/?$");
    private static final Pattern DEMO_PUT = Pattern.compile("^/admin/support/conversations/[^/]+/(?:assignment|resolution)/?$");
    private static final Pattern DEMO_DELETE = Pattern.compile("^/admin/traffic/runs/[^/]+/?$");
    private static final Pattern BEARER = Pattern.compile("^Bearer ([^,\\s]+)$", Pattern.CASE_INSENSITIVE);
    private final AdminTokens tokens;

    AdminWriteGuard(AdminTokens tokens) {
        this.tokens = tokens;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = UrlPathHelper.defaultInstance.getPathWithinApplication(request);
        String method = request.getMethod();
        return !(path.equals("/admin") || path.startsWith("/admin/")) || READ_METHODS.contains(method)
                || (method.equals("POST") && path.equals("/admin/auth/login"));
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        var headers = Collections.list(request.getHeaders("Authorization"));
        var bearer = BEARER.matcher(headers.size() == 1 ? headers.getFirst() : "");
        var role = bearer.matches() ? tokens.role(bearer.group(1)) : null;
        String path = UrlPathHelper.defaultInstance.getPathWithinApplication(request);
        if (role == AdminRole.OWNER || (role == AdminRole.DEMO && allowsDemo(request.getMethod(), path))) {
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

    private static boolean allowsDemo(String method, String path) {
        return switch (method) {
            case "POST" -> DEMO_POST.matcher(path).matches();
            case "PUT" -> DEMO_PUT.matcher(path).matches();
            case "DELETE" -> DEMO_DELETE.matcher(path).matches();
            default -> false;
        };
    }
}
