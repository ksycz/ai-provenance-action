import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";
import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

// This test checks that the bundle starts, not how fast: no start-time requirement
// exists. It spawns Node on a 6.6 MB bundle (about 0.6 s unloaded), which ran past
// Vitest's default 5 s timeout once under heavy load. The explicit limits below
// still fail a bundle that hangs.
const CHILD_TIMEOUT_MS = 25_000;
const TEST_TIMEOUT_MS = 30_000;

describe(
  "P6-M1 the committed bundle starts on a runner",
  { timeout: TEST_TIMEOUT_MS },
  () => {
    it("P6-M1-09: the file named in action.yml runs under this repo's package.json", () => {
      const action = loadYaml(readFileSync(join(repoRoot, "action.yml"), "utf8")) as {
        runs: { main: string };
      };
      const ws = mkdtempSync(join(tmpdir(), "bundle-start-"));
      writeFileSync(join(ws, "event.json"), "{}");
      writeFileSync(join(ws, "summary.md"), "");

      let output = "";
      try {
        // Run from the repo root, as a runner does, so "type": "module" in package.json applies.
        execFileSync(process.execPath, [join(repoRoot, action.runs.main)], {
          cwd: repoRoot,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: CHILD_TIMEOUT_MS,
          env: {
            PATH: process.env.PATH,
            GITHUB_EVENT_NAME: "push",
            GITHUB_EVENT_PATH: join(ws, "event.json"),
            GITHUB_REPOSITORY: "ksycz/demo-shop",
            GITHUB_WORKSPACE: ws,
            GITHUB_STEP_SUMMARY: join(ws, "summary.md"),
            GITHUB_OUTPUT: join(ws, "output"),
            "INPUT_GITHUB-TOKEN": "test-token",
            "INPUT_UPLOAD-ARTIFACT": "true",
            "INPUT_PR-COMMENT": "false",
          },
        });
      } catch (error) {
        const e = error as { stdout?: string; stderr?: string };
        output = `${e.stdout ?? ""}${e.stderr ?? ""}`;
      }

      expect(output).not.toMatch(
        /require is not defined|Cannot find module|SyntaxError/,
      );
      expect(output).toContain(
        "::error::this Action needs a pull_request event (got 'push')",
      );
      expect(readFileSync(join(ws, "summary.md"), "utf8")).toMatch(
        /^❌ \*\*AI provenance: error\*\*/,
      );
    });
  },
);
