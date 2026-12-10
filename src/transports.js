"use strict";

// Each transport sends one encoded DNS query and resolves with the raw
// response packet (a Buffer). Encoding, decoding and output live elsewhere,
// so every protocol behaves the same way.

const dgram = require("dgram");
const net = require("net");
const tls = require("tls");
const https = require("https");
const http2 = require("http2");

class QueryError extends Error {}

// Runs `start(done)` and settles once, either with done(err, value) or with
// a timeout error. `start` may return a cleanup function.
const withTimeout = (timeout, start) =>
  new Promise((resolve, reject) => {
    let cleanup = () => {};
    let settled = false;
    const done = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      if (err) reject(err);
      else resolve(value);
    };
    const timer = setTimeout(
      () => done(new QueryError(`no response after ${timeout} ms`)),
      timeout
    );
    try {
      cleanup = start(done) || cleanup;
    } catch (err) {
      done(err);
    }
  });

const udp = (query, { host, port, timeout }) =>
  withTimeout(timeout, (done) => {
    const socket = dgram.createSocket(net.isIPv6(host) ? "udp6" : "udp4");
    const id = query.readUInt16BE(0);
    socket.on("message", (msg) => {
      // Ignore stray datagrams that are not the answer to this query.
      if (msg.length >= 12 && msg.readUInt16BE(0) === id) done(null, msg);
    });
    socket.on("error", (err) => done(err));
    socket.send(query, port, host, (err) => err && done(err));
    return () => socket.close();
  });

// DNS over TCP and over TLS share the same framing: a two-byte length,
// then the message (RFC 1035 section 4.2.2, RFC 7858).
const stream = (query, { host, port, timeout }, secure) =>
  withTimeout(timeout, (done) => {
    const framed = Buffer.alloc(query.length + 2);
    framed.writeUInt16BE(query.length, 0);
    query.copy(framed, 2);

    const socket = secure
      ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host })
      : net.connect({ host, port });
    let received = Buffer.alloc(0);

    socket.on(secure ? "secureConnect" : "connect", () => socket.write(framed));
    socket.on("data", (chunk) => {
      received = Buffer.concat([received, chunk]);
      if (received.length < 2) return;
      const length = received.readUInt16BE(0);
      if (length < 12) return done(new QueryError("response is shorter than a DNS header"));
      if (received.length >= length + 2) done(null, received.subarray(2, length + 2));
    });
    socket.on("end", () => done(new QueryError("connection closed before the full response arrived")));
    socket.on("error", (err) => done(err));
    return () => socket.destroy();
  });

const tcp = (query, server) => stream(query, server, false);
const dot = (query, server) => stream(query, server, true);

// DNS over HTTPS in wire format (RFC 8484), sent as a POST. HTTP/2 is
// tried first, as the RFC recommends and some servers (Quad9) require;
// servers that only speak HTTP/1.1 are retried over https.
const dohHeaders = (query) => ({
  accept: "application/dns-message",
  "content-type": "application/dns-message",
  "content-length": query.length,
});

const dohResult = (done, status, chunks, url) =>
  status === 200
    ? done(null, Buffer.concat(chunks))
    : done(new QueryError(`HTTP ${status} from ${url}`));

const dohHttp2 = (query, { host, port, path, timeout }) =>
  withTimeout(timeout, (done) => {
    const session = http2.connect(`https://${host}:${port}`, {
      servername: net.isIP(host) ? undefined : host,
    });
    session.on("error", (err) => done(err));
    const req = session.request({ ":method": "POST", ":path": path, ...dohHeaders(query) });
    const chunks = [];
    let status;
    req.on("response", (headers) => (status = headers[":status"]));
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => dohResult(done, status, chunks, `https://${host}${path}`));
    req.on("error", (err) => done(err));
    req.end(query);
    return () => session.destroy();
  });

const dohHttp1 = (query, { host, port, path, timeout }) =>
  withTimeout(timeout, (done) => {
    const req = https.request(
      { host, port, path, method: "POST", headers: dohHeaders(query) },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => dohResult(done, res.statusCode, chunks, `https://${host}${path}`));
        res.on("error", (err) => done(err));
      }
    );
    req.on("error", (err) => done(err));
    req.end(query);
    return () => req.destroy();
  });

const doh = async (query, server) => {
  try {
    return await dohHttp2(query, server);
  } catch (err) {
    // ALPN refused h2, or the server closed the HTTP/2 connection.
    if (/HTTP2|ALPN|ERR_SSL_TLSV1_ALERT_NO_APPLICATION_PROTOCOL/.test(err.code || "")) {
      return dohHttp1(query, server);
    }
    throw err;
  }
};

module.exports = { udp, tcp, dot, doh, QueryError };
