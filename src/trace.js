"use strict";

// --trace: resolve a name iteratively, starting at the root servers and
// following each referral down to the authoritative answer, like
// `dig +trace`. Every hop is printed with the server that answered it.

const crypto = require("crypto");
const { queryOne, defaultServers, DEFAULT_TIMEOUT } = require("./lookup");
const { toRows } = require("./format");
const { renderTable, useColour } = require("./output");

const MAX_HOPS = 30;

// IANA root servers, IPv4 (https://www.iana.org/domains/root/servers).
const rootServers = [
  ["a.root-servers.net", "198.41.0.4"],
  ["b.root-servers.net", "170.247.170.2"],
  ["c.root-servers.net", "192.33.4.12"],
  ["d.root-servers.net", "199.7.91.13"],
  ["e.root-servers.net", "192.203.230.10"],
  ["f.root-servers.net", "192.5.5.241"],
  ["g.root-servers.net", "192.112.36.4"],
  ["h.root-servers.net", "198.97.190.53"],
  ["i.root-servers.net", "192.36.148.17"],
  ["j.root-servers.net", "192.58.128.30"],
  ["k.root-servers.net", "193.0.14.129"],
  ["l.root-servers.net", "199.7.83.42"],
  ["m.root-servers.net", "202.12.27.33"],
].map(([name, ip]) => ({ name, ip }));

const shuffle = (list) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

const lower = (name) => name.toLowerCase().replace(/\.$/, "");

// True if `name` is `zone` or below it.
const within = (name, zone) => {
  const n = lower(name);
  const z = lower(zone);
  return z === "" || n === z || n.endsWith(`.${z}`);
};

// Decides what a response means for the trace:
//   { kind: "answer" }                       records for the name
//   { kind: "referral", zone, servers }      delegation to a child zone;
//                                            servers carry glue IPs if any
//   { kind: "final" }                        NXDOMAIN, NODATA or an error
const nextStep = (packet) => {
  if (packet.rcode !== "NOERROR") return { kind: "final" };
  if ((packet.answers || []).length) return { kind: "answer" };
  const ns = (packet.authorities || []).filter((rr) => rr.type === "NS");
  if (!ns.length) return { kind: "final" };
  const glue = (packet.additionals || []).filter((rr) => rr.type === "A");
  const servers = ns.map((rr) => ({
    name: rr.data,
    ips: glue.filter((g) => lower(g.name) === lower(rr.data)).map((g) => g.data),
  }));
  return { kind: "referral", zone: ns[0].name || ".", servers };
};

// Finds an IPv4 address for a name server that came without glue, using
// the usual recursive resolvers.
const addressOf = async (name, timeout) => {
  for (const server of defaultServers.udp) {
    try {
      const { packet } = await queryOne("udp", { port: 53, ...server }, name, "A", "IN", timeout, {});
      const a = (packet.answers || []).find((rr) => rr.type === "A");
      if (a) return a.data;
    } catch (err) {
      // try the next resolver
    }
  }
  return null;
};

// Returns the hops for one name and type. Each hop is
// { zone, server, ip, rcode, elapsed, packet } or { zone, error }.
const traceOne = async (domain, type, options) => {
  const opts = { ...options, timeout: options.timeout || DEFAULT_TIMEOUT };
  const protocol = opts.protocol === "tcp" ? "tcp" : "udp";
  const edns = { ...opts.edns, rd: false };
  const hops = [];
  let zone = ".";
  let servers = shuffle(rootServers).map((s) => ({ name: s.name, ips: [s.ip] }));

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    let result = null;
    const errors = [];
    for (const server of servers) {
      const ips = server.ips.length ? server.ips : [await addressOf(server.name, opts.timeout)].filter(Boolean);
      for (const ip of ips) {
        try {
          const { packet, elapsed } = await queryOne(protocol, { host: ip, port: 53 }, domain, type, opts.networkClass, opts.timeout, edns);
          result = { zone, server: server.name, ip, rcode: packet.rcode, elapsed, packet };
          break;
        } catch (err) {
          errors.push(`${server.name} (${ip}): ${err.message}`);
        }
      }
      if (result) break;
      if (!ips.length) errors.push(`${server.name}: no address found`);
    }
    if (!result) {
      hops.push({ zone, error: errors.join("; ") || "no servers to ask" });
      return hops;
    }
    hops.push(result);

    const step = nextStep(result.packet);
    if (step.kind !== "referral") return hops;
    // A referral must move closer to the name; anything else is a loop or
    // a lame delegation.
    if (!within(domain, step.zone) || !within(step.zone, zone) || lower(step.zone) === lower(zone)) {
      hops.push({ zone: step.zone, error: `referral from ${zone} does not lead closer to ${domain}` });
      return hops;
    }
    zone = step.zone;
    servers = shuffle(step.servers);
  }
  hops.push({ zone, error: `gave up after ${MAX_HOPS} referrals` });
  return hops;
};

const hopRows = (hop, showTime) =>
  toRows(hop.packet, { server: `${hop.server} (${hop.ip})`, elapsed: hop.elapsed, showTime });

const trace = async (opts) => {
  const out = [];
  let ok = true;
  const colour = useColour(opts.color);
  for (const domain of opts.domains) {
    for (const type of opts.types) {
      const hops = await traceOne(domain, type, opts);
      if (hops[hops.length - 1].error) ok = false;
      if (opts.json) {
        out.push({
          domain,
          type,
          hops: hops.map((h) =>
            h.error
              ? { zone: h.zone, error: h.error }
              : { zone: h.zone, server: h.server, ip: h.ip, rcode: h.rcode, time_ms: Math.round(h.elapsed * 10) / 10, records: hopRows(h, false) }
          ),
        });
        continue;
      }
      for (const h of hops) {
        if (h.error) {
          console.error(`scriptdns: trace of ${domain} ${type} stopped at ${h.zone}: ${h.error}`);
          continue;
        }
        const time = `${Math.round(h.elapsed)}ms`;
        console.log(`;; ${h.zone} answered by ${h.server} (${h.ip}) in ${time}${h.rcode === "NOERROR" ? "" : `: ${h.rcode}`}`);
        const rows = hopRows(h, false);
        if (rows.length) console.log(renderTable(rows, { colour, time: false, nameserver: false }));
        console.log();
      }
    }
  }
  if (opts.json) console.log(JSON.stringify(out, null, 2));
  return ok;
};

module.exports = { trace, traceOne, nextStep, within, rootServers };
