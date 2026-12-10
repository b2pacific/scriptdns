"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseArgs, ArgError, normalizeDomain, parseServer, ptrName } = require("../src/args");

test("domain with record types", () => {
  const o = parseArgs(["google.com", "A", "MX"]);
  assert.deepEqual(o.domains, ["google.com"]);
  assert.deepEqual(o.types, ["A", "MX"]);
});

test("arguments may come in any order", () => {
  const o = parseArgs(["MX", "github.com", "@9.9.9.9", "--json"]);
  assert.deepEqual(o.domains, ["github.com"]);
  assert.deepEqual(o.types, ["MX"]);
  assert.deepEqual(o.servers, [{ host: "9.9.9.9", port: 0, protocol: "tcp" }]);
  assert.equal(o.json, true);
  assert.deepEqual(parseArgs(["--time", "@udp://1.1.1.1", "aaaa", "example.com"]).types, ["AAAA"]);
});

test("several domains, types and resolvers", () => {
  const o = parseArgs(["a.example", "b.example", "A", "TXT", "@udp://1.1.1.1", "@udp://8.8.8.8"]);
  assert.deepEqual(o.domains, ["a.example", "b.example"]);
  assert.deepEqual(o.types, ["A", "TXT"]);
  assert.equal(o.servers.length, 2);
});

test("flags take values with = or as the next argument", () => {
  const o = parseArgs(["-q", "example.com", "-t", "MX,ns", "--type=TXT", "-n", "udp://9.9.9.9", "--class", "ch"]);
  assert.deepEqual(o.domains, ["example.com"]);
  assert.deepEqual(o.types, ["MX", "NS", "TXT"]);
  assert.equal(o.servers[0].protocol, "udp");
  assert.equal(o.networkClass, "CH");
  assert.throws(() => parseArgs(["example.com", "-t"]), /needs a value/);
  assert.throws(() => parseArgs(["example.com", "-t", "BOGUS"]), /Unknown record type/);
});

test("a positional class is recognised", () => {
  assert.equal(parseArgs(["version.bind", "CH", "TXT"]).networkClass, "CH");
});

test("resolver given with a scheme", () => {
  const o = parseArgs(["github.com", "@tcp://9.9.9.9", "NS"]);
  assert.deepEqual(o.servers, [{ host: "9.9.9.9", port: 0, protocol: "tcp" }]);
});

test("help", () => {
  assert.deepEqual(parseArgs([]), { help: true });
  assert.deepEqual(parseArgs(["help"]), { help: true });
  assert.deepEqual(parseArgs(["example.com", "--help"]), { help: true });
});

test("unknown parameters are rejected", () => {
  assert.throws(() => parseArgs(["google.com", "--nope"]), ArgError);
});

test("accepts any valid domain name", () => {
  for (const name of ["foo.technology", "localhost", "example.com.", "_dmarc.gmail.com", "a.b.c.d.io", "."]) {
    assert.ok(normalizeDomain(name), name);
  }
  assert.equal(normalizeDomain("bücher.de"), "xn--bcher-kva.de");
});

test("rejects invalid domain names", () => {
  for (const name of ["", "-bad.com", "bad-.com", "a..b", "x".repeat(64) + ".com", "has space.com"]) {
    assert.equal(normalizeDomain(name), null, name);
  }
  assert.throws(() => parseArgs(["has space.com"]), /Invalid domain name/);
});

test("reverse needs an IP address", () => {
  assert.throws(() => parseArgs(["google.com", "-r"]), /not an IP address/);
});

test("reverse lookup is a PTR query that keeps the other options", () => {
  for (const argv of [["8.8.4.4", "-r", "@udp://9.9.9.9", "--json"], ["-x", "8.8.4.4", "--json", "@udp://9.9.9.9"]]) {
    const o = parseArgs(argv);
    assert.deepEqual(o.domains, ["4.4.8.8.in-addr.arpa"]);
    assert.deepEqual(o.types, ["PTR"]);
    assert.equal(o.servers[0].protocol, "udp");
    assert.equal(o.json, true);
  }
});

test("PTR names for IPv6", () => {
  assert.equal(
    ptrName("2001:db8::567:89ab"),
    "b.a.9.8.7.6.5.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.8.b.d.0.1.0.0.2.ip6.arpa"
  );
  assert.equal(ptrName("::ffff:192.0.2.1"), "1.0.2.0.0.0.0.c.f.f.f.f.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.ip6.arpa");
});

test("resolver ports are parsed", () => {
  assert.deepEqual(parseServer("@udp://1.1.1.1:5353"), { protocol: "udp", server: { host: "1.1.1.1", port: 5353 } });
  assert.deepEqual(parseServer("@udp://1.1.1.1"), { protocol: "udp", server: { host: "1.1.1.1", port: 0 } });
  assert.deepEqual(parseServer("@tcp://9.9.9.9:80"), { protocol: "tcp", server: { host: "9.9.9.9", port: 80 } });
  assert.deepEqual(parseServer("@tcp://[2606:4700:4700::1111]:53"), { protocol: "tcp", server: { host: "2606:4700:4700::1111", port: 53 } });
  assert.deepEqual(parseServer("@udp://[::1]"), { protocol: "udp", server: { host: "::1", port: 0 } });
  assert.deepEqual(parseServer("@9.9.9.9"), { protocol: null, server: { host: "9.9.9.9", port: 0 } });
});

test("DoH resolvers keep their path and default to /dns-query", () => {
  assert.deepEqual(parseServer("@https://dns.quad9.net:8443/dns-query").server, { host: "dns.quad9.net", port: 8443, path: "/dns-query" });
  assert.equal(parseServer("@https://cloudflare-dns.com").server.path, "/dns-query");
});

test("bad resolvers are rejected", () => {
  assert.throws(() => parseServer("@quic://1.1.1.1"), /Unknown resolver scheme/);
  assert.throws(() => parseServer("@udp://1.1.1.1:abc"), /port/);
  assert.throws(() => parseServer("@udp://1.1.1.1:70000"), ArgError);
});

test("record types are case-insensitive, de-duplicated and not limited to eight", () => {
  assert.deepEqual(parseArgs(["example.com", "mx", "Txt", "MX"]).types, ["MX", "TXT"]);
  assert.deepEqual(parseArgs(["_sip._tcp.example.com", "SRV", "caa", "ptr", "ds"]).types, ["SRV", "CAA", "PTR", "DS"]);
});

test("--class and -c set the class, case-insensitively", () => {
  assert.equal(parseArgs(["example.com", "--class=IN"]).networkClass, "IN");
  assert.equal(parseArgs(["example.com", "-c=ch"]).networkClass, "CH");
  assert.throws(() => parseArgs(["example.com", "--class=XX"]), /Invalid class/);
});

test("--protocol and -ptl pick the transport", () => {
  assert.equal(parseArgs(["example.com", "--protocol=UDP"]).protocol, "udp");
  assert.equal(parseArgs(["example.com", "-ptl=tls"]).protocol, "tls");
  assert.equal(parseArgs(["example.com", "@9.9.9.9", "--protocol=udp"]).servers[0].protocol, "udp");
  assert.equal(parseArgs(["example.com"]).protocol, "https");
  assert.throws(() => parseArgs(["example.com", "--protocol=quic"]), /Invalid protocol/);
});

test("A is queried when no type is given", () => {
  assert.deepEqual(parseArgs(["example.com"]).types, ["A"]);
});

test("--timeout takes a duration", () => {
  const { parseDuration } = require("../src/args");
  assert.equal(parseDuration("500ms"), 500);
  assert.equal(parseDuration("2s"), 2000);
  assert.equal(parseDuration("1.5"), 1500);
  assert.throws(() => parseDuration("soon"), /Invalid timeout/);
  assert.throws(() => parseDuration("0"), /Invalid timeout/);
  assert.equal(parseArgs(["example.com", "--timeout", "250ms"]).timeout, 250);
  assert.equal(parseArgs(["example.com"]).timeout, undefined);
});

test("EDNS flags and options", () => {
  const { parseSubnet } = require("../src/args");
  const o = parseArgs(["example.com", "--do", "--cd", "--nsid", "--no-rd", "--ecs", "192.0.2.77/24"]);
  assert.deepEqual(o.edns, { rd: false, dnssec: true, cd: true, ad: false, nsid: true, ecs: { family: 1, ip: "192.0.2.0", prefix: 24 } });
  assert.equal(parseArgs(["example.com"]).edns.rd, true);
  assert.deepEqual(parseSubnet("2001:db8:abcd:12::1/48"), { family: 2, ip: "2001:db8:abcd:0:0:0:0:0", prefix: 48 });
  assert.deepEqual(parseSubnet("10.1.2.3/20"), { family: 1, ip: "10.1.0.0", prefix: 20 });
  assert.throws(() => parseSubnet("10.0.0.0/33"), /Invalid client subnet/);
  assert.throws(() => parseSubnet("example.com/24"), /Invalid client subnet/);
});

test("--version", () => {
  assert.deepEqual(parseArgs(["-v"]), { version: true });
  assert.deepEqual(parseArgs(["example.com", "--version"]), { version: true });
});

test("each resolver keeps the protocol of its own scheme", () => {
  const o = parseArgs(["example.com", "@https://dns.google", "@udp://1.1.1.1", "@9.9.9.9", "--protocol=tls"]);
  assert.deepEqual(o.servers.map((s) => s.protocol), ["https", "udp", "tls"]);
  assert.equal(o.protocol, "tls");
  assert.deepEqual(parseArgs(["example.com", "@udp://1.1.1.1"]).protocol, "https");
});
