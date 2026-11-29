package dev.tourist.queue.internal;

import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.databind.json.JsonMapper;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.JWSObject;
import com.nimbusds.jose.Payload;
import com.nimbusds.jose.crypto.ECDSASigner;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;

class AdminQueueTokensTest {

    @Test
    void verifiesSharedAdminJwtCases() throws Exception {
        var now = Instant.parse("2030-01-01T00:00:00Z");
        var clock = Clock.fixed(now, ZoneOffset.UTC);
        var key = new ECKeyGenerator(Curve.P_256).keyID("admin").generate();
        var json = new JsonMapper();
        var fixtures = Path.of(System.getProperty("tourist.contracts.dir", "../contracts"), "fixtures", "admin-jwt.json");
        var cases = json.readTree(fixtures.toFile());
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        byte[] keys = new JWKSet(key.toPublicJWK()).toString().getBytes(UTF_8);
        server.createContext("/jwks", exchange -> {
            try (exchange) {
                exchange.sendResponseHeaders(200, keys.length);
                exchange.getResponseBody().write(keys);
            }
        });
        server.start();
        try {
            var tokens = new AdminQueueTokens(URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/jwks"), clock);
            assertAll(cases.valueStream().map(testCase -> () -> {
                long epoch = now.getEpochSecond();
                Map<String, Object> claims = new LinkedHashMap<>(Map.of(
                        "iss", "tourist-member", "aud", "support-admin", "role", "OWNER",
                        "sub", UUID.randomUUID().toString(), "jti", UUID.randomUUID().toString(),
                        "iat", epoch, "exp", epoch + 900, "display_name", "Owner"));
                testCase.get("claims").properties().forEach(entry -> {
                    var value = entry.getValue();
                    String name = entry.getKey();
                    if (value.isNull()) claims.remove(name);
                    else if (value.isIntegralNumber()) claims.put(name, epoch + value.asLong());
                    else if (value.isFloatingPointNumber()) claims.put(name, epoch + value.asDouble());
                    else claims.put(name, json.convertValue(value, Object.class));
                });
                var token = new JWSObject(new JWSHeader.Builder(JWSAlgorithm.ES256).keyID("admin").build(),
                        new Payload(json.writeValueAsString(claims)));
                token.sign(new ECDSASigner(key));
                assertEquals(testCase.get("accepted").asBoolean(), tokens.allows(token.serialize()),
                        testCase.get("name").asText());
            }));
        } finally {
            server.stop(0);
        }
    }
}
