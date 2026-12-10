"use strict";

// Turns the command-line arguments into a plain options object, so the
// parsing rules can be tested without touching the network.

const net = require("net");
const url = require("url");

// Queried when no type is given, as in dig and doggo.
const defaultTypes = ["A"];

// Every record type dns-packet can encode in a question. Meta types that
// need a different protocol flow (OPT, TSIG, TKEY, AXFR, IXFR) are left out.
const queryTypes = [
  "A", "AAAA", "AFSDB", "ANY", "APL", "CAA", "CDNSKEY", "CDS", "CERT",
  "CNAME", "DHCID", "DLV", "DNAME", "DNSKEY", "DS", "HINFO", "HIP",
  "IPSECKEY", "KEY", "KX", "LOC", "MX", "NAPTR", "NS", "NSEC", "NSEC3",
  "NSEC3PARAM", "NULL", "PTR", "RP", "RRSIG", "SIG", "SOA", "SPF", "SRV",
  "SSHFP", "TA", "TLSA", "TXT",
];

// Accepted protocol names and the transport each one selects.
// https_wireformat is kept as an alias: every DoH query is wire format now.
const serverType = {
  tls: "tls",
  https: "https",
  tcp: "tcp",
  udp: "udp",
  https_wireformat: "https",
};

const classes = ["IN", "CH", "HS", "CS", "ANY"];

class ArgError extends Error {}

// Returns the domain in ASCII (punycode) form, or null if it is not a
// valid DNS name. Any TLD length, single labels (localhost), a trailing
// dot, underscores (_dmarc.example.com) and IDNs are all accepted.
const normalizeDomain = (name) => {
  if (name === ".") return name;
  const ascii = url.domainToASCII(name.replace(/\.$/, ""));
  if (!ascii || ascii.length > 253) return null;
  const label = /^(?!-)[a-z0-9_-]{1,63}(?<!-)$/i;
  return ascii.split(".").every((l) => label.test(l)) ? ascii : null;
};

// Parses a resolver given as @[scheme://]host[:port][/path]. IPv6
// addresses go in brackets: @udp://[2606:4700:4700::1111]:53.
// Returns { protocol, server: { host, port, path } }. protocol is null when
// no scheme is given; port is 0 when not given so the transport's default
// applies; path is only set for DoH.
// Expands an IPv6 address to its 32 hex digits, including "::" and
// IPv4-mapped forms such as ::ffff:192.0.2.1.
const expandIPv6 = (ip) => {
  let addr = ip.replace(/%.*$/, "");
  const v4 = addr.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const [a, b, c, d] = v4[1].split(".").map(Number);
    addr = addr.replace(v4[1], `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`);
  }
  const [head, tail = ""] = addr.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = addr.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  return groups.map((g) => g.padStart(4, "0")).join("");
};

// Builds the PTR name for an IP: 8.8.4.4 -> 4.4.8.8.in-addr.arpa, and the
// 32 reversed nibbles under ip6.arpa for IPv6.
const ptrName = (ip) =>
  net.isIPv4(ip)
    ? `${ip.split(".").reverse().join(".")}.in-addr.arpa`
    : `${expandIPv6(ip).split("").reverse().join(".")}.ip6.arpa`;

const parseServer = (arg) => {
  let spec = arg.slice(1);
  let scheme = null;
  const sep = spec.indexOf("://");
  if (sep !== -1) {
    scheme = spec.slice(0, sep).toLowerCase();
    spec = spec.slice(sep + 3);
  }
  if (scheme !== null && !(scheme in serverType)) throw new ArgError(`Unknown resolver scheme: ${scheme}`);

  const m = spec.match(/^(\[[^\]]+\]|[^:/[\]]+)(?::([^/]*))?(\/.*)?$/);
  if (!m) throw new ArgError(`Invalid resolver address: ${arg}`);
  const [, rawHost, rawPort, path] = m;

  let port = 0;
  if (rawPort !== undefined) {
    port = /^\d+$/.test(rawPort) ? Number(rawPort) : NaN;
    if (!(port >= 1 && port <= 65535)) throw new ArgError(`Invalid resolver port in ${arg}`);
  }

  const server = { host: rawHost.replace(/^\[|\]$/g, ""), port };
  const protocol = scheme && serverType[scheme];
  if (protocol === "https") server.path = path && path !== "/" ? path : "/dns-query";
  return { protocol, server };
};

// Flags that take a value, as --flag=value or --flag value.
const valueFlags = {
  "-t": "type", "--type": "type",
  "-q": "query", "--query": "query",
  "-n": "nameserver", "--nameserver": "nameserver",
  "-c": "class", "--class": "class",
  "-p": "protocol", "-ptl": "protocol", "--protocol": "protocol",
  "--timeout": "timeout",
  "--config": "config",
  "--ecs": "ecs",
};

// Reads an EDNS Client Subnet such as 192.0.2.0/24 or 2001:db8::/48.
// The address is masked to the prefix, as RFC 7871 requires.
const parseSubnet = (value) => {
  const [ip, prefixText, extra] = value.split("/");
  const family = net.isIP(ip);
  const max = family === 4 ? 32 : 128;
  const prefix = prefixText === undefined ? max : /^\d+$/.test(prefixText) ? Number(prefixText) : NaN;
  if (!family || extra !== undefined || !(prefix >= 0 && prefix <= max)) {
    throw new ArgError(`Invalid client subnet: ${value} (use e.g. 192.0.2.0/24)`);
  }
  const bytes =
    family === 4
      ? ip.split(".").map(Number)
      : expandIPv6(ip).match(/../g).map((h) => parseInt(h, 16));
  const masked = bytes.map((b, i) => {
    const keep = Math.max(0, Math.min(8, prefix - i * 8));
    return b & ((0xff << (8 - keep)) & 0xff);
  });
  const address =
    family === 4
      ? masked.join(".")
      : masked.reduce((g, b, i) => (i % 2 ? g : [...g, ((b << 8) | masked[i + 1]).toString(16)]), []).join(":");
  return { family: family === 4 ? 1 : 2, ip: address, prefix };
};

// Reads a duration such as 500ms, 2s or 2 (seconds) into milliseconds.
const parseDuration = (value) => {
  const m = String(value).trim().match(/^(\d+(?:\.\d+)?)(ms|s)?$/);
  const ms = m ? Number(m[1]) * (m[2] === "ms" ? 1 : 1000) : NaN;
  if (!(ms > 0)) throw new ArgError(`Invalid timeout: ${value} (use e.g. 500ms or 2s)`);
  return ms;
};

// Flags that are on or off.
const boolFlags = {
  "-r": "reverse", "-x": "reverse", "--reverse": "reverse",
  "-J": "json", "--json": "json",
  "--time": "time",
  "-s": "short", "--short": "short",
  "--color": "color",
  "--no-color": "noColor",
  "--wireformat": "wireformat",
  "-h": "help", "--help": "help",
  "-v": "version", "--version": "version",
  "--do": "dnssec", "--dnssec": "dnssec",
  "--cd": "cd",
  "--ad": "ad",
  "--nsid": "nsid",
  "--trace": "trace",
  "--no-rd": "noRd",
};

// Positional class names. ANY and CS are only accepted with --class, so
// they are not mistaken for the ANY record type or a domain.
const positionalClasses = ["IN", "CH", "HS"];

// Arguments may come in any order, like dig and doggo:
//   scriptdns MX github.com @9.9.9.9
// A bare word is a record type if it names one, a class if it is IN, CH
// or HS, and a domain otherwise. Several domains, types and resolvers can
// be given; every combination is queried.
//
// `defaults` holds settings from the config file and environment (see
// src/config.js); each one applies only when the command line leaves that
// setting unset.
const parseArgs = (argv, defaults = {}) => {
  const names = [];
  const types = [];
  const servers = [];
  // color stays undefined unless asked for, meaning "decide from the terminal".
  const opts = { version: false, json: false, short: false, trace: false, time: false, reverse: false, help: false, color: undefined };
  // Each resolver keeps the protocol of its own scheme. --protocol applies
  // to resolvers given without one (TCP otherwise) and to the defaults
  // (DoH otherwise).
  let protocol = null;
  let networkClass = "IN";
  let classSet = false;
  let timeout;
  // Header bits and EDNS(0) options for the query; see encodeQuery().
  const edns = { rd: true, dnssec: false, cd: false, ad: false, nsid: false, ecs: null };

  const addType = (value) => {
    const type = value.toUpperCase();
    if (!queryTypes.includes(type)) throw new ArgError(`Unknown record type: ${value}`);
    if (!types.includes(type)) types.push(type);
  };
  const addServer = (value) => {
    const parsed = parseServer(value.startsWith("@") ? value : `@${value}`);
    servers.push({ ...parsed.server, protocol: parsed.protocol });
  };
  const setFlag = (flag, value) => {
    switch (flag) {
      case "type":
        return value.split(",").forEach(addType);
      case "query":
        return names.push(value);
      case "timeout":
        timeout = parseDuration(value);
        return;
      case "config":
        return; // read by src/config.js before parsing
      case "ecs":
        edns.ecs = parseSubnet(value);
        return;
      case "nameserver":
        return addServer(value);
      case "class":
        classSet = true;
        networkClass = value.toUpperCase();
        if (!classes.includes(networkClass)) {
          throw new ArgError(`Invalid class: ${networkClass} (use ${classes.join(", ")})`);
        }
        return;
      case "protocol": {
        const name = value.toLowerCase();
        if (!(name in serverType)) {
          throw new ArgError(`Invalid protocol: ${name} (use ${Object.keys(serverType).join(", ")})`);
        }
        protocol = serverType[name];
        return;
      }
    }
  };

  for (let i = 0; i < argv.length; ++i) {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    const flagName = arg.startsWith("-") && eq !== -1 ? arg.slice(0, eq) : arg;

    if (valueFlags[flagName]) {
      let value;
      if (eq !== -1 && flagName !== arg) value = arg.slice(eq + 1);
      else if (i + 1 < argv.length) value = argv[++i];
      else throw new ArgError(`${arg} needs a value`);
      setFlag(valueFlags[flagName], value);
    } else if (boolFlags[arg]) {
      if (boolFlags[arg] === "wireformat") protocol = "https";
      else if (boolFlags[arg] === "noColor") opts.color = false;
      else if (boolFlags[arg] === "noRd") edns.rd = false;
      else if (["dnssec", "cd", "ad", "nsid"].includes(boolFlags[arg])) edns[boolFlags[arg]] = true;
      else opts[boolFlags[arg]] = true;
    } else if (arg.startsWith("@")) {
      addServer(arg);
    } else if (arg.startsWith("-") && arg !== "-") {
      throw new ArgError(`Unknown parameter: ${arg}`);
    } else if (arg === "help") {
      opts.help = true;
    } else if (queryTypes.includes(arg.toUpperCase())) {
      addType(arg);
    } else if (positionalClasses.includes(arg.toUpperCase())) {
      classSet = true;
      networkClass = arg.toUpperCase();
    } else {
      names.push(arg);
    }
  }

  if (opts.version) return { version: true };
  if (opts.help || names.length === 0) return { help: true };

  try {
    if (!servers.length && defaults.nameserver) {
      [].concat(defaults.nameserver).forEach(addServer);
      // --protocol on the command line beats the scheme of a configured
      // nameserver.
      if (protocol) servers.forEach((s) => (s.protocol = protocol));
    }
    if (!protocol && defaults.protocol) setFlag("protocol", defaults.protocol);
    if (!types.length && defaults.type) [].concat(defaults.type).forEach((t) => setFlag("type", t));
    if (!classSet && defaults.class) setFlag("class", defaults.class);
    if (timeout === undefined && defaults.timeout !== undefined) setFlag("timeout", defaults.timeout);
  } catch (err) {
    if (err instanceof ArgError && defaults.source) err.message += ` (from ${defaults.source})`;
    throw err;
  }
  for (const key of ["json", "short", "time"]) opts[key] = opts[key] || defaults[key] === true;
  if (opts.color === undefined && typeof defaults.color === "boolean") opts.color = defaults.color;

  // A reverse lookup is a PTR query for the address's in-addr.arpa or
  // ip6.arpa name, sent like any other query.
  const domains = names.map((name) => {
    if (opts.reverse) {
      if (!net.isIP(name)) throw new ArgError(`${name} is not an IP address`);
      return ptrName(name);
    }
    const domain = normalizeDomain(name);
    if (!domain) throw new ArgError(`Invalid domain name: ${name}`);
    return domain;
  });

  return {
    domains,
    types: opts.reverse ? ["PTR"] : types.length ? types : defaultTypes,
    protocol: protocol || "https",
    servers: servers.map((s) => ({ ...s, protocol: s.protocol || protocol || "tcp" })),
    networkClass,
    json: opts.json,
    short: opts.short,
    trace: opts.trace,
    time: opts.time,
    color: opts.color,
    timeout,
    edns,
  };
};

module.exports = { parseArgs, ArgError, defaultTypes, queryTypes, normalizeDomain, parseServer, ptrName, parseDuration, parseSubnet };
