#!/usr/bin/env node

const help = require("../help");
const reverseMainFun = require("../reverse");

const { parseArgs, ArgError } = require("../src/args");
const { lookup } = require("../src/lookup");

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
  lookup(opts).then((ok) => {
    if (!ok) process.exitCode = 1;
  });
}
