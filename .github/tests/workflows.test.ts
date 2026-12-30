// Security invariants over every tracked workflow and composite action. These
// overlap zizmor on purpose: they run before push, in milliseconds. Untracked
// files are ignored, so scratch workflows in the working tree don't fail them.
//
// Line-based, not a YAML parser (node has none built in, and this suite adds
// no dependencies). It relies on the repo's two-space indentation.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { bash, REPO, tempDir, writeText } from './helpers.ts';

function tracked(...patterns: string[]): string[] {
	return execFileSync('git', ['ls-files', ...patterns], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
}

const workflows = tracked('.github/workflows/*.yml', '.github/workflows/*.yaml');
const actions = tracked('.github/actions/*/action.yml', '.github/actions/*/action.yaml');

const indent = (line: string): number => line.length - line.trimStart().length;
const lines = (file: string): string[] => readFileSync(join(REPO, file), 'utf8').split('\n');

/** Every `run:` script as { line, text }, block scalars included. */
function runScripts(file: string): { line: number; text: string }[] {
	const fileLines = lines(file);
	const scripts: { line: number; text: string }[] = [];
	for (const [index, line] of fileLines.entries()) {
		const runKey = line.match(/^\s*(?:- )?run:\s*(.*)$/);
		if (!runKey) {
			continue;
		}
		const value = runKey[1];
		if (!/^[|>]/.test(value)) {
			scripts.push({ line: index + 1, text: value });
			continue;
		}
		// A block scalar: every following line indented deeper than `run:` (or blank).
		const body: string[] = [];
		for (const next of fileLines.slice(index + 1)) {
			if (next.trim() !== '' && indent(next) <= indent(line)) {
				break;
			}
			body.push(next);
		}
		scripts.push({ line: index + 1, text: body.join('\n') });
	}
	return scripts;
}

// The one uses: pinned to a tag: the call to cd.yml in plugin-publish.yml and
// release-please.yml. cd.yml fails a caller that pins it to a hash, and the
// GCP identity it publishes with trusts it only at main or a semver tag. Only plugin-ci-workflows'
// release bot can create or move its tags (ruleset only-platform-bot-can-tag).
const taggedCd =
	/^ {4}uses: grafana\/plugin-ci-workflows\/\.github\/workflows\/cd\.yml@ci-cd-workflows\/v\d+\.\d+\.\d+ # zizmor: ignore\[unpinned-uses\]$/;

const cdCallers = ['plugin-publish.yml', 'release-please.yml'];

// One group per file: the checks for every workflow and composite action,
// plus the permission checks that only apply to workflows.
describe('workflows and composite actions', () => {
	test('finds tracked workflows and actions to check', () => {
		assert.ok(workflows.length > 0);
		assert.ok(actions.length > 0);
	});

	for (const file of [...workflows, ...actions]) {
		describe(file, () => {
			test('third-party uses: are pinned to a commit SHA with a # tag comment', () => {
				const bad: string[] = [];
				for (const [i, raw] of lines(file).entries()) {
					const line = raw.trim();
					const isUses = /^(- )?uses:/.test(line);
					const isLocal = /uses: (\$|\.)\//.test(line);
					const isPinned = /uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # \S+/.test(line);
					const isTaggedCd = cdCallers.some((name) => file.endsWith(name)) && taggedCd.test(raw);
					if (isUses && !isLocal && !isPinned && !isTaggedCd) {
						bad.push(`line ${i + 1}: ${line}`);
					}
				}
				assert.deepEqual(bad, []);
			});

			test('no ${{ }} expressions inside run: scripts', () => {
				const bad = runScripts(file)
					.filter((script) => script.text.includes('${{'))
					.map((script) => `line ${script.line}`);
				assert.deepEqual(bad, [], 'pass values through env: instead');
			});

			if (workflows.includes(file)) {
				test('defaults the token to no permissions (top-level permissions: {})', () => {
					assert.ok(lines(file).includes('permissions: {}'), 'workflow must default the token to no permissions');
				});

				test('every job declares its own permissions', () => {
					const missing = jobs(file)
						.filter((job) => !job.lines.some((line) => /^ {4}permissions:/.test(line)))
						.map((job) => job.name);
					assert.deepEqual(missing, []);
				});
			}
		});
	}
});

/** The events under `on:`, keyed by two-space indentation. */
function triggers(file: string): string[] {
	const fileLines = lines(file);
	const events: string[] = [];
	for (const line of fileLines.slice(fileLines.indexOf('on:') + 1)) {
		if (/^\S/.test(line)) {
			break; // next top-level key
		}
		const event = /^ {2}([\w-]+):/.exec(line);
		if (event) {
			events.push(event[1]);
		}
	}
	return events;
}

/** Whether `on: push:` is exactly `branches: [main]`: no other branch, and no tags or paths filter. */
function pushesOnlyMain(file: string): boolean {
	const fileLines = lines(file);
	const body: string[] = [];
	for (const line of fileLines.slice(fileLines.indexOf('  push:') + 1)) {
		if (/^ {0,2}\S/.test(line)) {
			break; // next event, or next top-level key
		}
		if (line.trim() !== '' && !line.trim().startsWith('#')) {
			body.push(line.trim());
		}
	}
	return body.join(',') === 'branches:,- main';
}

/** Each job under `jobs:` as { name, lines }, keyed by two-space indentation. */
function jobs(file: string): { name: string; lines: string[] }[] {
	const fileLines = lines(file);
	const found: { name: string; lines: string[] }[] = [];
	const jobsAt = fileLines.indexOf('jobs:');
	for (const line of fileLines.slice(jobsAt + 1)) {
		if (/^\S/.test(line)) {
			break; // next top-level key: the jobs block is over
		}
		const jobHeader = /^ {2}([\w-]+):\s*$/.exec(line);
		if (jobHeader) {
			found.push({ name: jobHeader[1], lines: [] });
		} else if (found.length > 0) {
			found[found.length - 1].lines.push(line);
		}
	}
	return found;
}

// The write permissions a job must not hold while running repo or package
// code: `pull-requests: write` posts on PRs, `contents: write` changes the
// repo and its releases.
const writeGrant = /^\s+(pull-requests|contents):\s*write/;

/** Whether a job's permissions include `pull-requests: write` or `contents: write`. */
function canWrite(job: { lines: string[] }): boolean {
	return job.lines.some((line) => /^ {6}/.test(line) && writeGrant.test(line));
}

/** A job's steps, each as the lines from its `- ` to the next one. */
function steps(jobLines: string[]): string[][] {
	const found: string[][] = [];
	let inSteps = false;
	for (const line of jobLines) {
		if (/^ {4}steps:/.test(line)) {
			inSteps = true;
		} else if (/^ {4}\S/.test(line)) {
			inSteps = false;
		} else if (inSteps && /^ {6}- /.test(line)) {
			found.push([line]);
		} else if (inSteps && found.length > 0) {
			found[found.length - 1].push(line);
		}
	}
	return found;
}

// Immutable releases are on, so a release published before its files are
// uploaded stays empty for good. release-please.yml publishes each release
// itself, as the last step of the job that uploads the files.
describe('release-please.yml publishes a release only after its files', () => {
	const releaseJobs = jobs('.github/workflows/release-please.yml');

	test('renderer publication runs after successful attachment even when the plugin build was skipped', () => {
		const renderer = releaseJobs.find((job) => job.name === 'publish-viz-renderer');
		assert.ok(renderer?.lines.includes("    if: ${{ !cancelled() && needs.attach.result == 'success' && needs.release-please.outputs.renderer-tag != '' }}"));
	});

	const attach = releaseJobs.find((job) => job.name === 'attach');
	const attachSteps = steps(attach?.lines ?? []).map((step) => step.join('\n'));
	const upload = attachSteps.findIndex((text) => /uses: softprops\/action-gh-release@/.test(text));
	const publish = attachSteps.findIndex((text) => /gh release edit "\$TAG" --draft=false/.test(text));

	test('the upload keeps the release a draft', () => {
		assert.notEqual(upload, -1, 'no softprops/action-gh-release step in the attach job');
		assert.match(attachSteps[upload], /^\s+draft: true$/m);
		assert.match(attachSteps[upload], /^\s+fail_on_unmatched_files: true$/m);
	});

	test('publishing is the last step, after the upload', () => {
		assert.equal(publish, attachSteps.length - 1);
		assert.ok(upload < publish);
		// A step with `if:` could run after a failed upload.
		assert.doesNotMatch(attachSteps[publish], /^\s+if:/m);
	});

	// Every way to publish: `--draft=false`, `draft: false`, `-f draft=false`,
	// a softprops step with no `draft:` (its default publishes), and
	// `gh release create` with no `--draft`.
	test('nothing else publishes a release', () => {
		for (const file of workflows) {
			const code = lines(file).filter((line) => !/^\s*#/.test(line));
			const publishers = code.filter((line) => /draft\s*[=:]\s*false/.test(line));
			assert.equal(publishers.length, file.endsWith('/release-please.yml') ? 1 : 0, file);
			for (const line of code.filter((text) => /gh release create/.test(text))) {
				assert.match(line, /--draft(?!=false)/, `${file}: gh release create without --draft:\n${line}`);
			}
			for (const job of jobs(file)) {
				for (const step of steps(job.lines).map((stepLines) => stepLines.join('\n'))) {
					if (/uses: softprops\/action-gh-release@/.test(step)) {
						assert.match(step, /^\s+draft: true$/m, `${file}: softprops step without draft: true:\n${step}`);
					}
				}
			}
		}
	});

	test('only grafana-relations-panel releases are "Latest"', () => {
		assert.match(attachSteps[publish], /^\s+LATEST: \$\{\{ matrix\.release\.id == 'grafana-relations-panel' \}\}$/m);
		assert.match(attachSteps[publish], /gh release edit "\$TAG" --draft=false --latest="\$LATEST"$/m);
	});

	// Runs a step's script as GitHub does (bash -e), with a fake `gh` that
	// prints `count` for `release view` and logs every call.
	function runWithFakeGh(t: TestContext, script: string, count: string, env: Record<string, string> = {}) {
		const dir = tempDir(t);
		const log = join(dir, 'gh.log');
		writeText(
			join(dir, 'bin/gh'),
			`#!/usr/bin/env bash\necho "$*" >> "${log}"\nif [ "$2" = view ]; then printf '%s' "$FAKE_COUNT"; fi\n`,
			{ executable: true },
		);
		writeText(join(dir, 'step.sh'), `set -e\n${script}\n`);
		const result = bash(join(dir, 'step.sh'), [], {
			env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, TAG: 'some-plugin/v1.2.3', FAKE_COUNT: count, ...env },
		});
		return { ...result, calls: existsSync(log) ? readFileSync(log, 'utf8') : '' };
	}

	const scriptWith = (file: string, text: string): string => {
		const found = runScripts(file).filter((script) => script.text.includes(text));
		assert.equal(found.length, 1, `${file}: one run script with ${text}`);
		return found[0].text;
	};

	for (const count of ['', '0', 'not a number']) {
		test(`a file count of '${count}' is not published`, (t) => {
			const script = scriptWith('.github/workflows/release-please.yml', 'gh release edit');
			const result = runWithFakeGh(t, script, count, { LATEST: 'false' });
			assert.notEqual(result.status, 0);
			assert.doesNotMatch(result.calls, /release edit/);
			assert.match(result.stdout, /::error::Release some-plugin\/v1\.2\.3 has no files/);
		});

		test(`release-guard.yml fails on a file count of '${count}'`, (t) => {
			const result = runWithFakeGh(t, scriptWith('.github/workflows/release-guard.yml', 'gh release view'), count);
			assert.notEqual(result.status, 0);
			assert.match(result.stdout, /::error::Release some-plugin\/v1\.2\.3 was published with no files/);
		});
	}

	test('a release with files is published, with the Latest choice', (t) => {
		const script = scriptWith('.github/workflows/release-please.yml', 'gh release edit');
		const result = runWithFakeGh(t, script, '3', { LATEST: 'false' });
		assert.equal(result.status, 0, result.stderr);
		assert.match(result.calls, /^release edit some-plugin\/v1\.2\.3 --draft=false --latest=false$/m);
	});

	test('release-guard.yml passes a release with files', (t) => {
		const result = runWithFakeGh(t, scriptWith('.github/workflows/release-guard.yml', 'gh release view'), '2');
		assert.equal(result.status, 0, result.stderr);
	});

	test('release-guard.yml runs when a release is published', () => {
		assert.deepEqual(triggers('.github/workflows/release-guard.yml'), ['release']);
	});
});

// Jobs that can write to a PR or to the repo must not execute anything a PR
// controls:
// no checkout of this repo, no package-manager or Node commands, no repo
// scripts, and no reusable-workflow calls. They may only read artifacts that
// a read-only job produced, and check out pinned third-party code.
describe('write tokens never run PR code', () => {
	const trustedReusable = taggedCd;
	const runsPrCode = /\b(pnpm|npm|npx|yarn|node)\b|\.github\/(scripts|actions)\//;

	for (const file of workflows) {
		for (const job of jobs(file).filter(canWrite)) {
			test(`${file}: ${job.name}`, () => {
				// One exception: plugin-ci-workflows' cd.yml, tag-pinned, in a workflow
				// that runs only by hand or on a push to main (plugin-publish.yml,
				// release-please.yml), never on a PR or another branch. cd.yml declares
				// contents: write at its top level, so a caller has to grant it.
				const callsReusable = job.lines.some((line) => /^ {4}uses:/.test(line));
				const callsPinnedCd = job.lines.some((line) => trustedReusable.test(line));
				const trustedTriggers = triggers(file).every(
					(event) => event === 'workflow_dispatch' || (event === 'push' && pushesOnlyMain(file)),
				);
				assert.ok(!callsReusable || (callsPinnedCd && trustedTriggers), 'calls a reusable workflow');
				for (const step of steps(job.lines)) {
					const text = step.join('\n');
					// A local action (`$/` or `./`) is code from the PR's own checkout.
					assert.doesNotMatch(text, /uses: (\$|\.)\//, `runs a local action from the PR:\n${text}`);
					if (/uses: actions\/checkout@/.test(text)) {
						assert.match(text, /^\s+repository:/m, `checks out this repo:\n${text}`);
						assert.doesNotMatch(text, /repository:.*github\.event\.pull_request/, `checks out the PR's repository:\n${text}`);
					}
					// Everything after `run:`, whether inline or a block.
					const runAt = text.indexOf('run:');
					const run = runAt === -1 ? '' : text.slice(runAt + 'run:'.length);
					assert.doesNotMatch(run, runsPrCode, `runs repo or package code:\n${text}`);
				}
			});
		}
	}

	// The checks above only see jobs that jobs() and canWrite() find. If the
	// line-based parsing ever misses one, that job would go unchecked, so
	// compare against every write grant in the raw file. (Each job here
	// grants one of the two, never both.)
	for (const file of workflows) {
		test(`${file}: every job with a write grant is checked`, () => {
			const grants = lines(file).filter((line) => writeGrant.test(line)).length;
			assert.equal(jobs(file).filter(canWrite).length, grants);
		});
	}
});

// `main` requires the `result` job of these workflows (DEVELOPING.md, "GitHub Actions workflows"). A job that is
// missing from its `needs`, or a result job that a failed need can skip, lets a failed run pass the required check.
describe('result jobs cover every job of their workflow', () => {
	// Jobs that only post PR comments: their failure must not block a merge.
	const notNeeded = ['compatibility-report'];

	for (const name of ['plugin-ci.yml', 'renderer.yml', 'i18n-verify.yml']) {
		test(name, () => {
			const all = jobs(`.github/workflows/${name}`);
			const result = all.find((job) => job.name === 'result');
			assert.ok(result, 'has no result job');
			assert.ok(result.lines.includes('    if: always()'), 'the result job needs `if: always()`');
			assert.ok(
				result.lines.some((line) =>
					line.endsWith("if: contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled')"),
				),
				'the result job needs the step that fails on a failed or cancelled need',
			);
			const needs = /^ {4}needs: \[(.*)\]$/.exec(result.lines.find((line) => /^ {4}needs:/.test(line)) ?? '');
			assert.deepEqual(
				needs?.[1].split(', ').sort(),
				all
					.map((job) => job.name)
					.filter((job) => job !== 'result' && !notNeeded.includes(job))
					.sort(),
			);
		});
	}

	// The Bench upload runs inside the reusable workflow that `e2e` calls, so its failure would fail `Plugin CI result`.
	test('bench-report.yml: a failed upload does not fail its caller', () => {
		const report = jobs('.github/workflows/bench-report.yml').find((job) => job.name === 'report');
		assert.ok(report?.lines.includes('    continue-on-error: true'));
	});
});

// A release that a release-please run creates is never reported again. If a later run failed the job, the matrix
// step and the build of that release would not run, and the draft would stay empty.
describe('release-please.yml: a failed release-please run does not stop the builds of the other runs', () => {
	const all = jobs('.github/workflows/release-please.yml');
	const runs = steps(all.find((job) => job.name === 'release-please')?.lines ?? []).filter((step) =>
		step.some((line) => /uses: \S+\/actions\/release-please$/.test(line)),
	);

	test('each run continues on error', () => {
		assert.equal(runs.length, 3);
		for (const run of runs) {
			assert.ok(run.includes('        continue-on-error: true'), run[0]);
		}
	});

	test('the failure of each run reaches the job that fails the workflow', () => {
		const ids = runs.map((run) => /^ {8}id: (\S+)$/.exec(run.find((line) => /^ {8}id:/.test(line)) ?? '')?.[1]);
		const failed = all.find((job) => job.name === 'release-please')?.lines.find((line) => /^ {6}failed:/.test(line)) ?? '';
		for (const id of ids) {
			assert.ok(id && failed.includes(`steps.${id}.outcome == 'failure'`), `the failed output does not read step '${id}'`);
		}
		const result = all.find((job) => job.name === 'release-please-result');
		assert.ok(result?.lines.includes("    if: needs.release-please.outputs.failed == 'true'"));
		assert.ok(result?.lines.some((line) => /^\s+exit 1$/.test(line)));
	});
});

test('release build steps pass the target arguments to build-target.sh', () => {
	const builds = jobs('.github/workflows/release-please.yml')
		.flatMap((job) => steps(job.lines))
		.map((step) => step.join('\n'))
		.filter((step) => /run:.*build-target\.sh/.test(step) && /^\s+SCRIPT:/m.test(step));
	assert.ok(builds.length > 0, 'no release build steps found');
	for (const step of builds) {
		assert.match(step, /^\s+SCRIPT_ARGS: \$\{\{ toJSON\(matrix\.release\.args \|\| fromJSON\('\[\]'\)\) \}\}$/m);
	}
});
