#!/usr/bin/env node

const dohMainFun = require("../doh");
const doudpMainFun = require("../doudp");
const dotcpMainFun = require("../dtcp");
const doh_wireformatMainFun = require("../doh_wireformat");
const dotlsMainFun = require("../dotls");
const help = require("../help");
const reverseMainFun = require("../reverse");

const { parseArgs, ArgError } = require("../src/args");

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (err) {
  if (!(err instanceof ArgError)) throw err;
  console.error(`scriptdns: ${err.message}`);
  console.error("Run `scriptdns help` for usage.");
  process.exit(2);
}

if (opts.help) {
  help();
  process.exit(0);
}

if (opts.reverse) {
  reverseMainFun(opts.domain);
} else {
  const { domain: hostName, types, serverName, port, dnsOver, queries } = opts;
  const network_class = opts.networkClass;

  if (dnsOver == 0) {
    dotlsMainFun(
      hostName,
      types,
      serverName,
      port ? port : 853,
      network_class,
      queries
    );
  } else if (dnsOver == 1 && serverName) {
    doh_wireformatMainFun(
      hostName,
      types,
      serverName,
      port ? port : 443,
      network_class,
      queries
    );
  } else if (dnsOver == 1) {
    dohMainFun(hostName, types, serverName, port ? port : 443, queries);
  } else if (dnsOver == 2) {
    dotcpMainFun(
      hostName,
      types,
      serverName,
      port ? port : 53,
      network_class,
      queries
    );
  } else if (dnsOver == 3) {
    doudpMainFun(
      hostName,
      types,
      serverName,
      port ? port : 53,
      network_class,
      queries
    );
  } else {
    doh_wireformatMainFun(
      hostName,
      types,
      serverName,
      port ? port : 443,
      network_class,
      queries
    );
  }
}
