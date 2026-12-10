"use strict";

// Default options from a JSON config file and SCRIPTDNS_* environment
// variables. Precedence, lowest to highest:
//   built-in defaults < config file < environment < command line

const fs = require("fs");
const os = require("os");
const path = require("path");
const { ArgError } = require("./args");

const keys = ["nameserver", "protocol", "type", "class", "timeout", "json", "short", "time", "color"];
const listKeys = ["nameserver", "type"];
const boolKeys = ["json", "short", "time", "color"];

// The first of these that exists is used, unless --config or
// SCRIPTDNS_CONFIG names a file.
const candidatePaths = (env = process.env, home = os.homedir()) => [
  path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "scriptdns", "config.json"),
  path.join(home, ".scriptdns.json"),
];

const configFlag = (argv) => {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--config") {
      if (i + 1 >= argv.length) throw new ArgError("--config needs a value");
      return argv[i + 1];
    }
    if (argv[i].startsWith("--config=")) return argv[i].slice(9);
  }
  return undefined;
};

const readFile = (file) => {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    throw new ArgError(`cannot read config file ${file}: ${err.code || err.message}`);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new ArgError(`config file ${file} is not valid JSON: ${err.message}`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new ArgError(`config file ${file} must hold a JSON object`);
  }
  for (const [key, value] of Object.entries(data)) {
    if (!keys.includes(key)) throw new ArgError(`unknown setting "${key}" in ${file} (use ${keys.join(", ")})`);
    if (boolKeys.includes(key) && typeof value !== "boolean") {
      throw new ArgError(`"${key}" in ${file} must be true or false`);
    }
  }
  return data;
};

const parseBool = (name, value) => {
  if (/^(1|true|yes|on)$/i.test(value)) return true;
  if (/^(0|false|no|off)$/i.test(value)) return false;
  throw new ArgError(`${name} must be true or false, not "${value}"`);
};

const fromEnv = (env) => {
  const values = {};
  for (const key of keys) {
    const name = `SCRIPTDNS_${key.toUpperCase()}`;
    const value = env[name];
    if (value === undefined || value === "") continue;
    if (boolKeys.includes(key)) values[key] = parseBool(name, value);
    else if (listKeys.includes(key)) values[key] = value.split(",").map((v) => v.trim()).filter(Boolean);
    else values[key] = value;
  }
  return values;
};

// Returns the merged defaults, with `source` naming where they came from
// so errors in them can say so.
const loadConfig = (argv, env = process.env, home = os.homedir()) => {
  const explicit = configFlag(argv) || env.SCRIPTDNS_CONFIG;
  let file;
  if (explicit) file = explicit;
  else file = candidatePaths(env, home).find((p) => fs.existsSync(p));

  const fileValues = file ? readFile(file) : {};
  const envValues = fromEnv(env);
  const sources = [file, Object.keys(envValues).length ? "SCRIPTDNS_* environment variables" : null].filter(Boolean);
  return { ...fileValues, ...envValues, source: sources.join(" or ") || undefined };
};

module.exports = { loadConfig, candidatePaths };
