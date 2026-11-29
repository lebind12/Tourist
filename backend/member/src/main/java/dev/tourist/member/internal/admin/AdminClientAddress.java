package dev.tourist.member.internal.admin;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.List;
import java.util.regex.Pattern;

final class AdminClientAddress {

    private static final Pattern IPV4 = Pattern.compile("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}");
    private static final Pattern IPV6 = Pattern.compile("[0-9a-fA-F:.]+");

    private final List<Network> trustedProxies;

    AdminClientAddress(String configured) {
        trustedProxies = configured.isBlank() ? List.of() : Arrays.stream(configured.split(",", -1))
                .map(String::strip)
                .map(Network::parse)
                .toList();
    }

    String resolve(String peer, Enumeration<String> forwarded) {
        var direct = literal(peer);
        if (direct == null) return peer;
        if (isTrusted(direct.getAddress()) && forwarded.hasMoreElements()) {
            String[] hops = forwarded.nextElement().split(",", -1);
            if (!forwarded.hasMoreElements()) {
                for (int index = hops.length - 1; index >= 0; index--) {
                    var hop = literal(hops[index].strip());
                    if (hop == null) break;
                    if (!isTrusted(hop.getAddress())) return hop.getHostAddress();
                }
            }
        }
        return direct.getHostAddress();
    }

    private boolean isTrusted(byte[] address) {
        return trustedProxies.stream().anyMatch(network -> network.contains(address));
    }

    private static InetAddress literal(String value) {
        try {
            if (value.indexOf(':') >= 0 && IPV6.matcher(value).matches()) {
                return InetAddress.getByName(value); // A colon restricts this call to IPv6 literal parsing.
            }
            if (IPV4.matcher(value).matches()) {
                String[] parts = value.split("\\.");
                var octets = new byte[4];
                for (int index = 0; index < octets.length; index++) {
                    int octet = Integer.parseInt(parts[index]);
                    if (octet > 255) return null;
                    octets[index] = (byte) octet;
                }
                return InetAddress.getByAddress(octets);
            }
        } catch (UnknownHostException ignored) {
            return null;
        }
        return null;
    }

    private record Network(byte[] address, int prefix) {
        static Network parse(String value) {
            String[] parts = value.split("/", -1);
            var address = literal(parts[0]);
            if (address == null || parts.length > 2) {
                throw new IllegalArgumentException("Invalid trusted proxy IP or CIDR: " + value);
            }
            byte[] bytes = address.getAddress();
            int bits = parts.length == 1 ? bytes.length * Byte.SIZE : Integer.parseInt(parts[1]);
            if (bits <= 0 || bits > bytes.length * Byte.SIZE) {
                throw new IllegalArgumentException("Invalid trusted proxy prefix: " + value);
            }
            return new Network(bytes, bits);
        }

        boolean contains(byte[] candidate) {
            if (candidate.length != address.length) return false;
            int wholeBytes = prefix / Byte.SIZE;
            int partialBits = prefix % Byte.SIZE;
            return Arrays.equals(address, 0, wholeBytes, candidate, 0, wholeBytes)
                    && (partialBits == 0 || ((address[wholeBytes] ^ candidate[wholeBytes]) & 0xff
                            & (0xff << (Byte.SIZE - partialBits))) == 0);
        }
    }
}
