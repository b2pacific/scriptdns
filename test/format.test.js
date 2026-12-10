"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const dnsPacket = require("dns-packet");
const { toRows, renderData, base32hex } = require("../src/format");

test("records are rendered in zone-file form", () => {
  assert.equal(renderData("MX", { preference: 10, exchange: "mx.example.com" }), "10 mx.example.com");
  assert.equal(
    renderData("SOA", { mname: "ns1.example.com", rname: "hostmaster.example.com", serial: 1, refresh: 2, retry: 3, expire: 4, minimum: 5 }),
    "ns1.example.com hostmaster.example.com 1 2 3 4 5"
  );
  assert.equal(renderData("TXT", [Buffer.from("v=spf1 -all"), Buffer.from('say "hi"')]), '"v=spf1 -all" "say \\"hi\\""');
  assert.equal(renderData("SRV", { priority: 0, weight: 5, port: 5060, target: "sip.example.com" }), "0 5 5060 sip.example.com");
  assert.equal(renderData("CAA", { flags: 0, tag: "issue", value: "letsencrypt.org" }), '0 issue "letsencrypt.org"');
  assert.equal(renderData("DS", { keyTag: 2371, algorithm: 13, digestType: 2, digest: Buffer.from([0xab, 0x01]) }), "2371 13 2 AB01");
});

test("unknown record data is shown, not replaced with a placeholder", () => {
  assert.equal(renderData("TYPE65280", Buffer.from([1, 2])), "\\# 2 0102");
});

test("base32hex matches RFC 4648 test vectors", () => {
  assert.equal(base32hex(Buffer.from("foobar")), "CPNMUOJ1E8");
  assert.equal(base32hex(Buffer.from("f")), "CO");
});

test("rows cover answers and authorities, each with the full query time", () => {
  const packet = dnsPacket.decode(
    dnsPacket.encode({
      type: "response",
      questions: [{ type: "A", name: "example.com" }],
      answers: [
        { type: "A", name: "example.com", ttl: 60, data: "192.0.2.1" },
        { type: "A", name: "example.com", ttl: 60, data: "192.0.2.2" },
      ],
      authorities: [{ type: "NS", name: "example.com", ttl: 300, data: "ns1.example.com" }],
    })
  );
  const rows = toRows(packet, { server: "1.1.1.1:53", elapsed: 42.4, showTime: true });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.time_ms), [42.4, 42.4, 42.4]);
  assert.deepEqual(rows.map((r) => r.section), ["answer", "answer", "authority"]);
  assert.deepEqual(rows[2], {
    name: "example.com", type: "NS", class: "IN", ttl: 300, address: "ns1.example.com",
    nameserver: "1.1.1.1:53", section: "authority", query_type: "A", time_ms: 42.4,
  });
});

test("queries carry EDNS with the requested bits and options", () => {
  const { encodeQuery, responseNotes } = require("../src/lookup");
  const q = dnsPacket.decode(encodeQuery("example.com", "A", "IN", { rd: false, dnssec: true, cd: true, nsid: true, ecs: { family: 1, ip: "192.0.2.0", prefix: 24 } }));
  assert.equal(q.flags & dnsPacket.RECURSION_DESIRED, 0);
  assert.ok(q.flags & (1 << 4));
  const opt = q.additionals[0];
  assert.equal(opt.udpPayloadSize, 1232);
  assert.equal(opt.flag_do, true);
  assert.deepEqual(opt.options.map((o) => o.code), [3, 8]);
  assert.equal(opt.options[1].ip, "192.0.2.0");

  const plain = dnsPacket.decode(encodeQuery("example.com", "A", "IN"));
  assert.ok(plain.flags & dnsPacket.RECURSION_DESIRED);
  assert.equal(plain.additionals[0].flag_do, false);

  const ede = Buffer.concat([Buffer.from([0, 15]), Buffer.from("blocked by policy")]);
  const response = dnsPacket.decode(dnsPacket.encode({
    type: "response",
    questions: [{ type: "A", name: "example.com" }],
    additionals: [{ type: "OPT", name: ".", options: [{ code: 3, data: Buffer.from("fra1") }, { code: 15, data: ede }] }],
  }));
  assert.deepEqual(responseNotes(response), ['NSID "fra1"', "EDE 15 (Blocked): blocked by policy"]);
});
