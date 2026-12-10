"use strict";

// Transport tests against local fake servers, so they need no network.

const test = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("dgram");
const net = require("net");
const dnsPacket = require("dns-packet");
const { udp, tcp } = require("../src/transports");
const { encodeQuery } = require("../src/lookup");

const answerFor = (query) =>
  dnsPacket.encode({
    type: "response",
    id: dnsPacket.decode(query).id,
    flags: dnsPacket.RECURSION_DESIRED | dnsPacket.RECURSION_AVAILABLE,
    questions: dnsPacket.decode(query).questions,
    answers: [{ type: "A", name: "example.com", ttl: 60, data: "192.0.2.1" }],
  });

const listenUdp = (onMessage) =>
  new Promise((resolve) => {
    const server = dgram.createSocket("udp4");
    server.on("message", (msg, rinfo) => onMessage(server, msg, rinfo));
    server.bind(0, "127.0.0.1", () => resolve(server));
  });

const listenTcp = (onQuery) =>
  new Promise((resolve) => {
    const server = net.createServer((socket) => {
      let buf = Buffer.alloc(0);
      socket.on("data", (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (buf.length >= 2 && buf.length >= buf.readUInt16BE(0) + 2) {
          onQuery(socket, buf.subarray(2, buf.readUInt16BE(0) + 2));
        }
      });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

test("udp ignores datagrams with the wrong id", async () => {
  const server = await listenUdp((s, msg, { port, address }) => {
    const wrong = Buffer.from(answerFor(msg));
    wrong.writeUInt16BE((wrong.readUInt16BE(0) + 1) & 0xffff, 0);
    s.send(wrong, port, address);
    s.send(answerFor(msg), port, address);
  });
  const query = encodeQuery("example.com", "A", "IN");
  const raw = await udp(query, { host: "127.0.0.1", port: server.address().port, timeout: 2000 });
  assert.equal(dnsPacket.decode(raw).answers[0].data, "192.0.2.1");
  server.close();
});

test("udp times out instead of hanging", async () => {
  const server = await listenUdp(() => {});
  const query = encodeQuery("example.com", "A", "IN");
  await assert.rejects(
    udp(query, { host: "127.0.0.1", port: server.address().port, timeout: 200 }),
    /no response after 200 ms/
  );
  server.close();
});

test("tcp reassembles a response split into single bytes", async () => {
  const server = await listenTcp(async (socket, query) => {
    const answer = answerFor(query);
    const framed = Buffer.concat([Buffer.from([answer.length >> 8, answer.length & 0xff]), answer]);
    for (const byte of framed) {
      socket.write(Buffer.from([byte]));
      await new Promise((r) => setImmediate(r));
    }
  });
  const query = encodeQuery("example.com", "A", "IN");
  const raw = await tcp(query, { host: "127.0.0.1", port: server.address().port, timeout: 2000 });
  assert.equal(dnsPacket.decode(raw).answers[0].data, "192.0.2.1");
  server.close();
});

test("tcp reports a connection closed mid-response", async () => {
  const server = await listenTcp((socket) => socket.end(Buffer.from([0, 40, 1, 2, 3])));
  const query = encodeQuery("example.com", "A", "IN");
  await assert.rejects(
    tcp(query, { host: "127.0.0.1", port: server.address().port, timeout: 2000 }),
    /closed before the full response/
  );
  server.close();
});

test("a truncated UDP answer is retried over TCP on the same port", async () => {
  const { queryOne } = require("../src/lookup");
  const tcpServer = await listenTcp((socket, query) => {
    const answer = answerFor(query);
    socket.end(Buffer.concat([Buffer.from([answer.length >> 8, answer.length & 0xff]), answer]));
  });
  const { port } = tcpServer.address();
  const udpServer = dgram.createSocket("udp4");
  await new Promise((r) => udpServer.bind(port, "127.0.0.1", r));
  udpServer.on("message", (msg, rinfo) => {
    const truncated = dnsPacket.encode({
      type: "response",
      id: dnsPacket.decode(msg).id,
      flags: dnsPacket.TRUNCATED_RESPONSE,
      questions: dnsPacket.decode(msg).questions,
    });
    udpServer.send(truncated, rinfo.port, rinfo.address);
  });
  const { packet } = await queryOne("udp", { host: "127.0.0.1", port }, "example.com", "A", "IN", 2000);
  assert.equal(packet.answers[0].data, "192.0.2.1");
  udpServer.close();
  tcpServer.close();
});
