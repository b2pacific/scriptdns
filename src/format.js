"use strict";

// Turns a decoded DNS response into output rows, rendering each record's
// data the way dig and zone files do.

const hex = (buf) => Buffer.from(buf).toString("hex").toUpperCase();
const b64 = (buf) => Buffer.from(buf).toString("base64");
// Base32 with the extended hex alphabet, unpadded (RFC 4648), as used for
// NSEC3 hashed owner names.
const base32hex = (buf) => {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUV";
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
};
const quote = (s) => `"${String(s).replace(/(["\\])/g, "\\$1")}"`;

const renderers = {
  A: (d) => d,
  AAAA: (d) => d,
  NS: (d) => d,
  CNAME: (d) => d,
  DNAME: (d) => d,
  PTR: (d) => d,
  MX: (d) => `${d.preference} ${d.exchange}`,
  SOA: (d) =>
    `${d.mname} ${d.rname} ${d.serial} ${d.refresh} ${d.retry} ${d.expire} ${d.minimum}`,
  // A TXT record can hold several strings; show them all, quoted.
  TXT: (d) => (Array.isArray(d) ? d : [d]).map((s) => quote(s.toString())).join(" "),
  SPF: (d) => renderers.TXT(d),
  SRV: (d) => `${d.priority} ${d.weight} ${d.port} ${d.target}`,
  CAA: (d) => `${d.flags} ${d.tag} ${quote(d.value)}`,
  HINFO: (d) => `${quote(d.cpu)} ${quote(d.os)}`,
  RP: (d) => `${d.mbox} ${d.txt}`,
  NAPTR: (d) =>
    `${d.order} ${d.preference} ${quote(d.flags)} ${quote(d.services)} ${quote(d.regexp)} ${d.replacement}`,
  DS: (d) => `${d.keyTag} ${d.algorithm} ${d.digestType} ${hex(d.digest)}`,
  CDS: (d) => renderers.DS(d),
  DNSKEY: (d) => `${d.flags} 3 ${d.algorithm} ${b64(d.key)}`,
  CDNSKEY: (d) => renderers.DNSKEY(d),
  RRSIG: (d) =>
    `${d.typeCovered} ${d.algorithm} ${d.labels} ${d.originalTTL} ${d.expiration} ${d.inception} ${d.keyTag} ${d.signersName} ${b64(d.signature)}`,
  NSEC: (d) => `${d.nextDomain} ${d.rrtypes.join(" ")}`,
  NSEC3: (d) =>
    `${d.algorithm} ${d.flags} ${d.iterations} ${d.salt.length ? hex(d.salt) : "-"} ${base32hex(d.nextDomain)} ${d.rrtypes.join(" ")}`,
  TLSA: (d) => `${d.usage} ${d.selector} ${d.matchingType} ${hex(d.certificate)}`,
  SSHFP: (d) => `${d.algorithm} ${d.hash} ${d.fingerprint}`,
};

// Anything without a renderer: raw bytes become RFC 3597 \# notation,
// objects are listed as key=value.
const renderData = (type, data) => {
  if (renderers[type]) return String(renderers[type](data));
  if (Buffer.isBuffer(data)) return `\\# ${data.length} ${hex(data)}`;
  if (data && typeof data === "object") {
    return Object.entries(data)
      .map(([k, v]) => `${k}=${Buffer.isBuffer(v) ? hex(v) : v}`)
      .join(" ");
  }
  return String(data);
};

const formatTime = (ms) => `${ms < 10 ? ms.toFixed(1) : Math.round(ms)}ms`;

// Returns one row per answer and authority record. Keys are plain
// identifiers so the JSON output is easy to use with jq.
const toRows = (packet, { server, elapsed, showTime }) => {
  const queryType = packet.questions[0] ? packet.questions[0].type : "";
  const sections = [
    ["answer", packet.answers || []],
    ["authority", packet.authorities || []],
  ];
  return sections.flatMap(([section, records]) =>
    records.map((rr) => {
      const row = {
        name: rr.name,
        type: rr.type,
        class: rr.class,
        ttl: rr.ttl,
        address: renderData(rr.type, rr.data),
        nameserver: server,
        section,
        query_type: queryType,
      };
      if (showTime) row.time_ms = Math.round(elapsed * 10) / 10;
      return row;
    })
  );
};

module.exports = { toRows, renderData, formatTime, base32hex };
