#!/usr/bin/env node

const { help, version } = require("../src/help");

const { parseArgs, ArgError } = require("../src/args");
const { lookup } = require("../src/lookup");
const { loadConfig } = require("../src/config");
const { trace } = require("../src/trace");

let opts;
try {
  const argv = process.argv.slice(2);
  opts = parseArgs(argv, loadConfig(argv));
} catch (err) {
  if (!(err instanceof ArgError)) throw err;
  console.error(`scriptdns: ${err.message}`);
  console.error("Run `scriptdns help` for usage.");
  process.exit(2);
}

if (opts.version) {
  console.log(`scriptdns ${version}`);
  process.exit(0);
}

if (opts.help) {
  help();
  process.exit(0);
}

(opts.trace ? trace(opts) : lookup(opts)).then((ok) => {
  if (!ok) process.exitCode = 1;
});
