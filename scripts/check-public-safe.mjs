// Fails when a tracked file holds something that must never be in this repo:
// credentials, env files, uploaded files, or internal operations documents.
// Prints the file and rule only, never the matched value (CI logs are public).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64e6 }).split("\0").filter(Boolean);

const BLOCKED_PATHS = [
  [/(^|\/)\.env(?!(\.[\w-]+)*\.example$)/, "env file"],
  [/(^|\/)public\/uploads\//, "uploaded file"],
  [/\.(pem|p12|pfx|dump|sqlite3?|db|bak|csv|xlsx?)$/i, "key, database or data export"],
  [/(^|\/)docs\/.*\.md$/, "internal document (keep outside the repo)"],
];

const SECRETS = [
  [/-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----\s*[A-Za-z0-9+/=]{20,}/, "private key"],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/, "AWS key"],
  [/\bAIza[\w-]{35}\b/, "Google API key"],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{50,})/, "GitHub token"],
  [/\bsk-(?:ant|proj)-[\w-]{20,}/, "AI provider key"],
  [/\bgsk_[A-Za-z0-9]{30,}/, "Groq key"],
  [/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/, "payment key"],
  [/\bFLWSECK(?:_TEST)?-[A-Za-z0-9-]{12,}/, "Flutterwave key"],
  [/\bx(?:keysib|smtpsib)-[a-f0-9]{20,}/, "Brevo key"],
  [/\bnpg_[A-Za-z0-9]{10,}/, "Neon password"],
  [/\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{20,}/, "signed token"],
  [/\b(?:postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?|smtps?):\/\/[^\s:/@"'`$<{]+:[^\s@"'`$<{]{3,}@/, "connection string with a password"],
  [/\bpassword is [`"'][^`"'\s]{8,}[`"']/i, "written-down password"],
];
// Obvious fakes used by tests, templates and CI's throwaway databases.
const FAKE = /abcd|1234|platform|someone|ownkey|placeholder|example|:password@|:pass@|@localhost|@127\.0\.0\.1/i;

const problems = [];
for (const file of files) {
  for (const [rule, what] of BLOCKED_PATHS) if (rule.test(file)) problems.push(`${file}: ${what}`);
  let raw;
  try { raw = readFileSync(file); } catch { continue; }
  if (raw.length > 5e6) continue;
  const utf16 = raw[0] === 0xff && raw[1] === 0xfe;
  if (!utf16 && raw.subarray(0, 4000).includes(0)) continue;
  raw.toString(utf16 ? "utf16le" : "utf8").split("\n").forEach((line, i) => {
    for (const [rule, what] of SECRETS) {
      const hit = line.match(rule);
      if (hit && !FAKE.test(line.slice(hit.index, hit.index + hit[0].length + 12))) problems.push(`${file}:${i + 1}: ${what}`);
    }
  });
}

if (problems.length) {
  console.error(`Not safe to publish:\n${problems.map((p) => `  ${p}`).join("\n")}`);
  console.error("Remove it, and replace any real credential: a pushed secret must be treated as leaked.");
  process.exit(1);
}
console.log(`OK: ${files.length} tracked files checked.`);
