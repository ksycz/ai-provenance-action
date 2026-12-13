import {
  mkdtempSync,
  readFileSync,
  existsSync,
  symlinkSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { load as loadYaml } from "js-yaml";
import nock from "nock";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../src/adapters/run.js";
import { reportSchema } from "../src/core/build-report.js";

import {
  LABEL_GATE,
  repoRoot,
  resetWorkspace,
  serveConfig,
  serveNoConfig,
  servePr,
  setup,
} from "./helpers/action-harness.js";

let workspace: string;

beforeEach(() => {
  nock.disableNetConnect();
  workspace = resetWorkspace();
});

afterEach(() => {
  nock.cleanAll();
  nock.enableNetConnect();
});

describe("P5-M3 outputs, job summary and artifact", () => {
  it("P5-M3-01: outputs ai_tagged, ai_files (a JSON array), report_path and verdict are set", async () => {
    serveNoConfig();
    servePr({ ai: true });
    const { deps, rec } = setup();

    await run(deps);

    expect(rec.outputs).toEqual({
      ai_tagged: "true",
      ai_files: '["src/cart.ts"]',
      report_path: "ai-provenance-report.json",
      verdict: "pass",
    });
    expect(JSON.parse(rec.outputs.ai_files!)).toEqual(["src/cart.ts"]);
    const report = JSON.parse(
      readFileSync(join(workspace, "ai-provenance-report.json"), "utf8"),
    );
    const validate = new Ajv2020({ strict: true }).compile(reportSchema);
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    expect(report.run).toEqual({
      repository: "ksycz/demo-shop",
      workflow: "ci",
      runId: 987654,
      runAttempt: 1,
      event: "pull_request",
    });
    expect(rec.failed).toEqual([]);
    expect(nock.isDone()).toBe(true);
  });

  it("P5-M3-02: verdict fail calls setFailed; warn emits a warning and does not fail", async () => {
    serveConfig(LABEL_GATE("enforce"));
    servePr({ ai: true });
    const failing = setup();
    await run(failing.deps);
    expect(failing.rec.outputs.verdict).toBe("fail");
    expect(failing.rec.failed).toEqual([
      "AI provenance verdict: fail. See the job summary for the gates that failed.",
    ]);

    serveConfig(LABEL_GATE("warn"));
    servePr({ ai: true });
    const warning = setup();
    await run(warning.deps);
    expect(warning.rec.outputs.verdict).toBe("warn");
    expect(warning.rec.failed).toEqual([]);
    expect(warning.rec.warnings).toEqual([
      "AI provenance verdict: warn. See the job summary for the gates that did not pass.",
    ]);
  });

  it("P5-M3-03: the job summary is written in every outcome, including failure", async () => {
    serveNoConfig();
    servePr({ ai: false });
    const quiet = setup();
    await run(quiet.deps);
    expect(quiet.rec.summaries).toHaveLength(1);
    expect(quiet.rec.summaries[0]).toMatch(/^✅ .*no AI-assisted commits/);

    serveConfig(LABEL_GATE("enforce"));
    servePr({ ai: true });
    const failing = setup();
    await run(failing.deps);
    expect(failing.rec.summaries).toHaveLength(1);
    expect(failing.rec.summaries[0]).toMatch(/^❌ /);

    // An error before any report exists still leaves a summary behind.
    const broken = setup({}, { eventName: "push", payload: {} });
    await run(broken.deps);
    expect(broken.rec.summaries).toHaveLength(1);
    expect(broken.rec.summaries[0]).toMatch(
      /^❌ \*\*AI provenance: error\*\*: this Action needs a pull&#95;request event/,
    );
    expect(broken.rec.failed).toEqual([
      "this Action needs a pull_request event (got 'push')",
    ]);
  });

  it("P5-M3-04: the artifact is named ai-provenance-<pr>-<run_attempt>", async () => {
    serveNoConfig();
    servePr({ ai: true });
    const { deps, rec } = setup({}, { runAttempt: 3 });

    await run(deps);

    // run() resolves the workspace with realpath (for its path-traversal check), and on
    // macOS os.tmpdir() sits under the /var -> /private/var symlink, so compare real paths.
    const realWorkspace = realpathSync(workspace);
    expect(rec.uploads).toEqual([
      {
        name: "ai-provenance-42-3",
        files: [join(realWorkspace, "ai-provenance-report.json")],
        root: realWorkspace,
      },
    ]);
  });

  it("P5-M3-05: upload-artifact false writes the file but skips the upload", async () => {
    serveNoConfig();
    servePr({ ai: true });
    const { deps, rec } = setup({
      uploadArtifact: false,
      reportPath: "out/report.json",
    });

    await run(deps);

    expect(existsSync(join(workspace, "out/report.json"))).toBe(true);
    expect(rec.uploads).toEqual([]);
    expect(rec.outputs.report_path).toBe("out/report.json");
  });

  it("P5-M3-06: a mutation-report path outside the workspace is rejected", async () => {
    const outside = mkdtempSync(join(tmpdir(), "provenance-outside-"));
    writeFileSync(join(outside, "mutation.json"), "{}");
    mkdirSync(join(workspace, "reports"));
    symlinkSync(join(outside, "mutation.json"), join(workspace, "reports/link.json"));

    for (const path of [
      "../outside/mutation.json",
      join(outside, "mutation.json"),
      "reports/link.json",
    ]) {
      const { deps, rec } = setup({ mutationReport: path });
      await run(deps);
      expect(rec.failed, path).toEqual([
        `mutation-report must be a file inside the workspace (got '${path}')`,
      ]);
      expect(rec.summaries[0], path).toMatch(/^❌ \*\*AI provenance: error\*\*/);
    }
    expect(nock.pendingMocks()).toEqual([]); // rejected before any API call
  });

  it("P5-M3-09: report-retention-days is passed to the upload; unset leaves the repository default", async () => {
    serveNoConfig();
    servePr({ ai: true });
    const unset = setup();
    await run(unset.deps);
    expect(unset.rec.uploads).toHaveLength(1);
    expect(unset.rec.uploads[0]!.retentionDays).toBeUndefined();

    for (const [input, days] of [
      ["1", 1],
      ["30", 30],
      ["400", 400],
      [" 90 ", 90],
    ] as const) {
      serveNoConfig();
      servePr({ ai: true });
      const { deps, rec } = setup({ reportRetentionDays: input });
      await run(deps);
      expect(rec.failed, input).toEqual([]);
      expect(rec.uploads[0]!.retentionDays, input).toBe(days);
    }
  });

  it("P5-M3-10: a report-retention-days that is not a whole number from 1 to 400 is rejected", async () => {
    for (const input of ["0", "401", "-1", "7.5", "1e2", "abc", "0x10", "30 days"]) {
      const { deps, rec } = setup({ reportRetentionDays: input });
      await run(deps);
      expect(rec.failed, input).toEqual([
        `report-retention-days must be a whole number from 1 to 400 (got '${input}')`,
      ]);
      expect(rec.summaries[0], input).toMatch(/^❌ \*\*AI provenance: error\*\*/);
      expect(rec.uploads, input).toEqual([]);
    }
    expect(nock.pendingMocks()).toEqual([]); // rejected before any API call
  });

  it("P5-M3-08: a mutation-report inside the workspace is read and scored on the AI files", async () => {
    mkdirSync(join(workspace, "reports"));
    writeFileSync(
      join(workspace, "reports/mutation.json"),
      readFileSync(join(repoRoot, "test/fixtures/stryker/stryker-js.json")),
    );
    serveConfig(`version: 1
policy:
  gates:
    - id: mutation
      type: mutation-score
      threshold: 0
      scope: ai-files
`);
    servePr({ ai: true });
    const { deps, rec } = setup({ mutationReport: "reports/mutation.json" });

    await run(deps);

    const report = JSON.parse(
      readFileSync(join(workspace, "ai-provenance-report.json"), "utf8"),
    );
    expect(report.gates[0]).toMatchObject({ id: "mutation", result: "pass" });
    expect(report.gates[0].details.filesInScope).toEqual(["src/cart.ts"]);
    expect(typeof report.gates[0].details.score).toBe("number");
    expect(rec.failed).toEqual([]);
  });

  it("P5-M3-07: action.yml inputs and outputs match the README table", () => {
    const action = loadYaml(readFileSync(join(repoRoot, "action.yml"), "utf8")) as {
      inputs: Record<string, unknown>;
      outputs: Record<string, unknown>;
    };
    const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
    const rows = (heading: string) => {
      const section = readme.slice(readme.indexOf(`## ${heading}`));
      const body = section.slice(
        0,
        section.indexOf("\n## ", 1) === -1 ? undefined : section.indexOf("\n## ", 1),
      );
      return [...body.matchAll(/^\| `([a-z_-]+)`\s*\|/gm)].map((m) => m[1]);
    };

    expect(rows("Inputs")).toEqual(Object.keys(action.inputs));
    expect(rows("Outputs")).toEqual(Object.keys(action.outputs));
  });

  it("P5-M3-11: a report-path through a symlinked folder that points outside is refused, and nothing is written outside", async () => {
    const outside = mkdtempSync(join(realpathSync(tmpdir()), "provenance-outside-"));
    symlinkSync(outside, join(workspace, "out"));

    for (const path of ["out/report.json", "out/a/b/report.json"]) {
      serveNoConfig();
      servePr({ ai: true });
      const { deps, rec } = setup({ reportPath: path });
      await run(deps);
      expect(rec.failed, path).toEqual([
        `report-path must be a file inside the workspace (got '${path}')`,
      ]);
      expect(rec.uploads, path).toEqual([]);
      expect(readdirSync(outside), path).toEqual([]);
    }
  });

  it("P5-M3-12: a report-path that is a symlinked file pointing outside is refused, whether or not its target exists", async () => {
    const outside = mkdtempSync(join(realpathSync(tmpdir()), "provenance-outside-"));
    writeFileSync(join(outside, "existing.json"), "{}");
    symlinkSync(join(outside, "existing.json"), join(workspace, "existing.json"));
    symlinkSync(join(outside, "missing.json"), join(workspace, "dangling.json"));

    for (const path of ["existing.json", "dangling.json"]) {
      serveNoConfig();
      servePr({ ai: true });
      const { deps, rec } = setup({ reportPath: path });
      await run(deps);
      expect(rec.failed, path).toEqual([
        `report-path must be a file inside the workspace (got '${path}')`,
      ]);
      expect(rec.uploads, path).toEqual([]);
    }
    expect(readdirSync(outside).sort()).toEqual(["existing.json"]);
    expect(readFileSync(join(outside, "existing.json"), "utf8")).toBe("{}");
  });

  it("P5-M3-13: a new report-path in a normal subfolder, existing or not, is written and uploaded", async () => {
    mkdirSync(join(workspace, "reports"));
    for (const path of ["reports/report.json", "new/a/report.json"]) {
      serveNoConfig();
      servePr({ ai: true });
      const { deps, rec } = setup({ reportPath: path });
      await run(deps);
      expect(rec.failed, path).toEqual([]);
      expect(existsSync(join(workspace, path)), path).toBe(true);
      expect(rec.uploads[0]!.files, path).toEqual([
        join(realpathSync(workspace), path),
      ]);
    }
  });
});
