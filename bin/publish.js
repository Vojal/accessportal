#!/usr/bin/env node
/**
 * Publish one approved post to LinkedIn from the terminal.
 *
 *   npm run publish:linkedin -- --file drafts/monday.txt
 *   npm run publish:linkedin -- --text "..." --visibility CONNECTIONS
 *   cat post.txt | npm run publish:linkedin -- --stdin --dry-run
 */
import fs from "node:fs";
import { publishPost, tokenStatus, MAX_COMMENTARY_LENGTH } from "../src/linkedin.js";

const USAGE = `Usage:
  npm run publish:linkedin -- --file <path>
  npm run publish:linkedin -- --text "<post text>"
  npm run publish:linkedin -- --stdin

Options:
  --visibility PUBLIC|CONNECTIONS   default PUBLIC
  --dry-run                         print the request body, publish nothing
  --status                          show the stored LinkedIn connection
`;

function parseArgs(argv) {
  const args = { visibility: "PUBLIC" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--file":
      case "--text":
      case "--visibility":
        args[arg.slice(2)] = argv[++i];
        break;
      case "--stdin":
        args.stdin = true;
        break;
      case "--dry-run":
        args.dryRun = true;
        break;
      case "--status":
        args.status = true;
        break;
      case "-h":
      case "--help":
        args.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}\n\n${USAGE}`);
    }
  }
  return args;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(USAGE);
    return;
  }

  if (args.status) {
    console.log(tokenStatus());
    return;
  }

  let text;
  if (args.file) text = fs.readFileSync(args.file, "utf8");
  else if (args.text) text = args.text;
  else if (args.stdin) text = await readStdin();
  else throw new Error(`Nothing to publish.\n\n${USAGE}`);

  text = text.trim();
  console.log(`${text.length} / ${MAX_COMMENTARY_LENGTH} characters`);

  const result = await publishPost({
    text,
    visibility: args.visibility,
    dryRun: Boolean(args.dryRun),
  });

  if (result.dryRun) {
    console.log("\n--- dry run, nothing published ---");
    console.log(JSON.stringify(result.request, null, 2));
    return;
  }

  console.log(`\nPublished: ${result.url}`);
}

main().catch((err) => {
  console.error(`\n${err.message}`);
  process.exit(1);
});
