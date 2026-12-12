import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { runCli } from '../src/cli/commands.js';
import { checklist } from '../src/cli/display.js';
import { LearnBuildError, type ErrorCode } from '../src/domain/errors.js';
import type { ProjectState } from '../src/domain/types.js';
import { applyPlan, resolveDecision, startTask, verifyTask, waiveCriterion, type WaiveCriterionInput } from '../src/domain/workflow.js';
import { classifyPrompt, preToolDecision, promptContext } from '../src/hooks/hooks.js';
import { renderProjectClaudeMd, renderTemplates } from '../src/install/install.js';
import { migrateAndValidate, projectStateSchema } from '../src/state/schema.js';
import { AT, authProject, authScenario } from './helpers.js';

function throwsCode(fn: () => unknown, code: ErrorCode): void {
  assert.throws(fn, (error: unknown) => error instanceof LearnBuildError && error.code === code, code);
}

const pass = (criterionId: string) => ({ criterionId, outcome: 'pass' as const, evidenceRef: `.learn-build/evidence/${criterionId}.txt` });
const failed = (criterionId: string) => ({ criterionId, outcome: 'fail' as const, evidenceRef: `.learn-build/evidence/${criterionId}.txt` });

/** auth-01 (one criterion) is executing. */
function auth01Executing(): ProjectState {
  let s = resolveDecision(authScenario(), { decisionId: 'auth-strategy', selection: 'sessions', confirmationRef: 'm1', at: AT }).state;
  s = startTask(s, { taskId: 'auth-01', authorisationRef: 'm2', at: AT }).state;
  return s;
}

/** auth-01 is complete and auth-02 (criteria login-works and bad-password-rejected) is executing. */
function auth02Executing(): ProjectState {
  let s = auth01Executing();
  s = verifyTask(s, { taskId: 'auth-01', results: [pass('decision-recorded')], at: AT }).state;
  s = startTask(s, { taskId: 'auth-02', authorisationRef: 'm3', at: AT }).state;
  return s;
}

const WAIVE: WaiveCriterionInput = {
  taskId: 'auth-02',
  criterionId: 'bad-password-rejected',
  reason: 'The learner dropped password checks from this step.',
  authorisationRef: 'learner-message-42',
  at: AT,
};

describe('T22 a learner can waive a criterion of the step in progress', () => {
  test('the criterion stays in state with the reason, time and authorisation, and an event is recorded', () => {
    const before = auth02Executing();
    const { state, events } = waiveCriterion(before, WAIVE);
    const task = state.tasks['auth-02']!;
    assert.equal(task.acceptanceCriteria.length, 2, 'nothing is removed');
    assert.deepEqual(task.acceptanceCriteria[1], {
      id: 'bad-password-rejected',
      description: 'An invalid password returns 401',
      waived: { reason: WAIVE.reason, at: AT, authorisationRef: 'learner-message-42' },
    });
    assert.equal(task.status, 'executing', 'waiving does not complete the task');
    assert.equal(state.status, 'executing');
    assert.deepEqual(events, [
      {
        type: 'criterion_waived',
        at: AT,
        details: { taskId: 'auth-02', criterionId: 'bad-password-rejected', reason: WAIVE.reason, authorisationRef: 'learner-message-42' },
      },
    ]);
    assert.equal(before.tasks['auth-02']!.acceptanceCriteria[1]!.waived, undefined, 'the input state is not changed');
    projectStateSchema.validate(state);
  });

  test('after a waiver, the task completes when every other criterion passes a fresh run', () => {
    const waived = waiveCriterion(auth02Executing(), WAIVE).state;
    throwsCode(() => verifyTask(waived, { taskId: 'auth-02', results: [], at: AT }), 'VERIFICATION_REJECTED');
    throwsCode(
      () => verifyTask(waived, { taskId: 'auth-02', results: [pass('login-works'), pass('bad-password-rejected')], at: AT }),
      'VERIFICATION_REJECTED',
    );
    const done = verifyTask(waived, { taskId: 'auth-02', results: [pass('login-works')], at: AT }).state;
    assert.equal(done.tasks['auth-02']!.status, 'complete');
    assert.equal(done.status, 'complete');
    projectStateSchema.validate(done);
  });

  test('a criterion recorded as failing can be waived, and the plan can then grow again', () => {
    // The case that prompted this: the step was built without one part, so its check was honestly recorded as failing.
    let s = verifyTask(auth02Executing(), { taskId: 'auth-02', results: [pass('login-works'), failed('bad-password-rejected')], at: AT }).state;
    assert.equal(s.status, 'executing');
    throwsCode(() => applyPlan(s, { tasks: [{ id: 'next-step', title: 'Next', acceptanceCriteria: [{ id: 'ok', description: 'runs' }] }] }, AT), 'INVALID_TRANSITION');
    s = waiveCriterion(s, WAIVE).state;
    s = verifyTask(s, { taskId: 'auth-02', results: [pass('login-works')], at: AT }).state;
    assert.equal(s.tasks['auth-02']!.status, 'complete');
    s = applyPlan(s, { tasks: [{ id: 'next-step', title: 'Next', acceptanceCriteria: [{ id: 'ok', description: 'runs' }] }] }, AT).state;
    assert.equal(s.tasks['next-step']!.status, 'pending');
  });

  test('a waiver is refused without a reason or an authorisation reference', () => {
    const s = auth02Executing();
    throwsCode(() => waiveCriterion(s, { ...WAIVE, reason: '' }), 'INVALID_INPUT');
    throwsCode(() => waiveCriterion(s, { ...WAIVE, reason: '   ' }), 'INVALID_INPUT');
    throwsCode(() => waiveCriterion(s, { ...WAIVE, authorisationRef: ' ' }), 'CONFIRMATION_REQUIRED');
  });

  test('a waiver is refused for an unknown task or criterion', () => {
    const s = auth02Executing();
    throwsCode(() => waiveCriterion(s, { ...WAIVE, taskId: 'ghost' }), 'UNKNOWN_TASK');
    throwsCode(() => waiveCriterion(s, { ...WAIVE, criterionId: 'ghost' }), 'INVALID_INPUT');
  });

  test('a waiver is refused on a task that is not in progress', () => {
    throwsCode(() => waiveCriterion(auth01Executing(), WAIVE), 'INVALID_TRANSITION');
    const done = verifyTask(auth02Executing(), { taskId: 'auth-02', results: [pass('login-works'), pass('bad-password-rejected')], at: AT }).state;
    throwsCode(() => waiveCriterion(done, { ...WAIVE, criterionId: 'login-works' }), 'INVALID_TRANSITION');
  });

  test('a criterion that passed in the latest run, or is already waived, cannot be waived', () => {
    const ran = verifyTask(auth02Executing(), { taskId: 'auth-02', results: [pass('login-works'), failed('bad-password-rejected')], at: AT }).state;
    throwsCode(() => waiveCriterion(ran, { ...WAIVE, criterionId: 'login-works' }), 'INVALID_TRANSITION');
    const waived = waiveCriterion(ran, WAIVE).state;
    throwsCode(() => waiveCriterion(waived, WAIVE), 'INVALID_TRANSITION');
  });

  test('the last criterion still to be run needs a replacement, which must then pass', () => {
    const s = auth01Executing();
    const last = { ...WAIVE, taskId: 'auth-01', criterionId: 'decision-recorded' };
    throwsCode(() => waiveCriterion(s, last), 'INVALID_INPUT');
    throwsCode(() => waiveCriterion(s, { ...last, replacement: { id: 'decision-recorded', description: 'again' } }), 'DUPLICATE_ID');
    throwsCode(() => waiveCriterion(s, { ...last, replacement: { id: 'Bad Id', description: 'x' } }), 'INVALID_INPUT');
    throwsCode(() => waiveCriterion(s, { ...last, replacement: { id: 'noted', description: ' ' } }), 'INVALID_INPUT');

    const { state, events } = waiveCriterion(s, { ...last, replacement: { id: 'choice-noted', description: 'The choice is in PROJECT.md' } });
    const criteria = state.tasks['auth-01']!.acceptanceCriteria;
    assert.equal(criteria.length, 2);
    assert.deepEqual(criteria[1], { id: 'choice-noted', description: 'The choice is in PROJECT.md', replaces: 'decision-recorded' });
    assert.equal(events[0]!.details['replacementId'], 'choice-noted');
    projectStateSchema.validate(state);

    throwsCode(() => verifyTask(state, { taskId: 'auth-01', results: [], at: AT }), 'VERIFICATION_REJECTED');
    const failedRun = verifyTask(state, { taskId: 'auth-01', results: [failed('choice-noted')], at: AT }).state;
    assert.equal(failedRun.tasks['auth-01']!.status, 'executing');
    const done = verifyTask(failedRun, { taskId: 'auth-01', results: [pass('choice-noted')], at: AT }).state;
    assert.equal(done.tasks['auth-01']!.status, 'complete');
  });

  test('a replacement is refused while other criteria remain to be run', () => {
    throwsCode(() => waiveCriterion(auth02Executing(), { ...WAIVE, replacement: { id: 'other', description: 'x' } }), 'INVALID_INPUT');
  });

  test('a plan cannot add criteria that are already waived', () => {
    const planned = applyPlan(
      authScenario(),
      {
        tasks: [
          {
            id: 'sneaky',
            title: 'Sneaky',
            acceptanceCriteria: [{ id: 'c', description: 'd', waived: { reason: 'r', at: AT, authorisationRef: 'x' } } as never],
          },
        ],
      },
      AT,
    ).state;
    assert.deepEqual(planned.tasks['sneaky']!.acceptanceCriteria, [{ id: 'c', description: 'd' }]);
  });
});

describe('state file version 2', () => {
  test('a version 1 file loads unchanged and is saved as version 2', async () => {
    const repo = await authProject();
    const raw = JSON.parse(await readFile(repo.paths.state, 'utf8')) as Record<string, unknown>;
    await writeFile(repo.paths.state, JSON.stringify({ ...raw, schemaVersion: 1 }));
    const loaded = await repo.workflow.read();
    assert.equal(loaded.schemaVersion, 2);
    assert.deepEqual({ ...loaded, schemaVersion: 1 }, { ...raw, schemaVersion: 1 });
    await repo.updateWorkflow((s) => resolveDecision(s, { decisionId: 'auth-strategy', selection: 'sessions', confirmationRef: 'm', at: AT }));
    assert.equal((JSON.parse(await readFile(repo.paths.state, 'utf8')) as Record<string, unknown>)['schemaVersion'], 2);
  });

  test('a LearnBuild that only knows version 1 refuses a version 2 file', () => {
    const olderSchema = { ...projectStateSchema, currentVersion: 1, migrations: {} };
    assert.throws(
      () => migrateAndValidate(olderSchema, waiveCriterion(auth02Executing(), WAIVE).state),
      (e: unknown) => e instanceof LearnBuildError && e.code === 'UNSUPPORTED_SCHEMA_VERSION',
    );
  });

  test('the schema rejects hand-edited waivers that break the rules', () => {
    const invalid = (edit: (s: any) => void): void => {
      const s = structuredClone(waiveCriterion(auth02Executing(), WAIVE).state) as any;
      edit(s);
      throwsCode(() => projectStateSchema.validate(s), 'SCHEMA_INVALID');
    };
    invalid((s) => { s.tasks['auth-02'].acceptanceCriteria[0].waived = { reason: 'r', at: AT, authorisationRef: 'x' }; });
    invalid((s) => { s.tasks['auth-02'].acceptanceCriteria[1].waived.reason = ''; });
    invalid((s) => { delete s.tasks['auth-02'].acceptanceCriteria[1].waived.authorisationRef; });
    invalid((s) => { s.tasks['auth-02'].acceptanceCriteria[0].replaces = 'login-works'; });
    invalid((s) => { s.tasks['auth-02'].acceptanceCriteria.push({ id: 'new', description: 'd', replaces: 'ghost' }); });
  });

  test('a complete task must have an accepted run that passes every criterion not waived', () => {
    const s = structuredClone(verifyTask(waiveCriterion(auth02Executing(), WAIVE).state, { taskId: 'auth-02', results: [pass('login-works')], at: AT }).state) as any;
    projectStateSchema.validate(s);
    delete s.tasks['auth-02'].acceptanceCriteria[1].waived;
    throwsCode(() => projectStateSchema.validate(s), 'SCHEMA_INVALID');
  });
});

describe('waived criteria in the checklist', () => {
  test('a waived check is shown as waived, never as a plain pass', () => {
    const waived = waiveCriterion(auth02Executing(), WAIVE).state;
    assert.match(checklist(waived), /🔨 Implement authentication \(in progress, 1 check waived\)/);
    const done = verifyTask(waived, { taskId: 'auth-02', results: [pass('login-works')], at: AT }).state;
    assert.match(checklist(done), /✅ Implement authentication \(1 check waived\)/);
    assert.match(checklist(done), /✅ Choose authentication strategy$/m);
  });
});

describe('learnbuild task waive', () => {
  async function executingProject() {
    const repo = await authProject();
    await repo.updateWorkflow((s) => resolveDecision(s, { decisionId: 'auth-strategy', selection: 'sessions', confirmationRef: 'm', at: AT }));
    await repo.updateWorkflow((s) => startTask(s, { taskId: 'auth-01', authorisationRef: 'm', at: AT }));
    await repo.updateWorkflow((s) => verifyTask(s, { taskId: 'auth-01', results: [pass('decision-recorded')], at: AT }));
    await repo.updateWorkflow((s) => startTask(s, { taskId: 'auth-02', authorisationRef: 'm', at: AT }));
    return repo;
  }
  const cli = (root: string, args: string[]) => runCli(args, { cwd: root, now: () => AT });

  test('records the waiver at the expected revision and appends an event', async () => {
    const repo = await executingProject();
    const { revision } = await repo.workflow.read();
    const result = await cli(repo.paths.root, [
      'task', 'waive', '--id', 'auth-02', '--criterion', 'bad-password-rejected', '--reason', 'Dropped from this step',
      '--confirm-ref', 'learner-message-1', '--expected-revision', String(revision),
    ]);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    const task = (await repo.workflow.read()).tasks['auth-02']!;
    assert.equal(task.acceptanceCriteria[1]!.waived?.reason, 'Dropped from this step');
    const events = (await readFile(repo.paths.events, 'utf8')).trim().split('\n').map((line) => JSON.parse(line) as { type: string });
    assert.equal(events.at(-1)!.type, 'criterion_waived');
  });

  test('refuses a missing reason, a second criterion and a stale revision', async () => {
    const repo = await executingProject();
    const root = repo.paths.root;
    const base = ['task', 'waive', '--id', 'auth-02', '--criterion', 'bad-password-rejected', '--confirm-ref', 'r'];
    assert.equal((await cli(root, base)).exitCode, 2, 'no --reason');
    assert.equal((await cli(root, [...base, '--reason', ''])).exitCode, 2, 'empty --reason');
    assert.equal((await cli(root, [...base, '--reason', 'x', '--criterion', 'login-works'])).exitCode, 2, 'two criteria');
    const stale = await cli(root, [...base, '--reason', 'x', '--expected-revision', '1']);
    assert.equal(stale.exitCode, 1);
    assert.equal((stale.output['error'] as { code: string }).code, 'REVISION_CONFLICT');
  });

  test('takes a replacement as id=description', async () => {
    const repo = await authProject();
    await repo.updateWorkflow((s) => resolveDecision(s, { decisionId: 'auth-strategy', selection: 'sessions', confirmationRef: 'm', at: AT }));
    await repo.updateWorkflow((s) => startTask(s, { taskId: 'auth-01', authorisationRef: 'm', at: AT }));
    const result = await cli(repo.paths.root, [
      'task', 'waive', '--id', 'auth-01', '--criterion', 'decision-recorded', '--reason', 'Recorded elsewhere',
      '--confirm-ref', 'r', '--replacement', 'choice-noted=The choice is in PROJECT.md',
    ]);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    assert.equal((await repo.workflow.read()).tasks['auth-01']!.acceptanceCriteria[1]!.replaces, 'decision-recorded');
  });
});

describe('a waiver needs the learner\'s own "waive <check>" message', () => {
  const CRITERIA = ['login-works', 'bad-password-rejected'];

  test('only "waive" followed by a waivable check name is a waiver', () => {
    for (const text of ['waive bad-password-rejected', 'Waive bad-password-rejected.', 'waive bad password rejected']) {
      assert.deepEqual(classifyPrompt(text, null, CRITERIA), { intent: 'waive', criterion: 'bad-password-rejected' }, text);
    }
    for (const text of ['waive', 'waive it', 'waive bad-password-rejected?', 'ok waive bad-password-rejected', 'waive tests-pass', 'please waive login-works']) {
      assert.notEqual(classifyPrompt(text, null, CRITERIA).intent, 'waive', text);
    }
    assert.deepEqual(classifyPrompt('waive login-works', null, null), { intent: 'other' }, 'no task in progress');
    assert.deepEqual(classifyPrompt('ok', null, CRITERIA), { intent: 'go' }, 'a go-ahead is not a waiver');
  });

  test('the command runs only on the turn the learner named that check', async () => {
    const repo = await authProject();
    const root = repo.paths.root;
    await repo.updateWorkflow((s) => resolveDecision(s, { decisionId: 'auth-strategy', selection: 'sessions', confirmationRef: 'm', at: AT }));
    await repo.updateWorkflow((s) => startTask(s, { taskId: 'auth-01', authorisationRef: 'm', at: AT }));
    await repo.updateWorkflow((s) => verifyTask(s, { taskId: 'auth-01', results: [pass('decision-recorded')], at: AT }));
    await repo.updateWorkflow((s) => startTask(s, { taskId: 'auth-02', authorisationRef: 'm', at: AT }));

    const say = (prompt: string, promptId = 'p') => promptContext(JSON.stringify({ cwd: root, prompt, prompt_id: promptId }));
    const bash = (command: string) => preToolDecision(JSON.stringify({ cwd: root, tool_name: 'Bash', tool_input: { command } }));
    const blocked = async (command: string) => {
      const outcome = await bash(command);
      return outcome !== 'pass' && !outcome.allowed;
    };
    const WAIVE_CMD = (criterion: string) => `learnbuild task waive --id auth-02 --criterion ${criterion} --reason 'Dropped' --confirm-ref 'x'`;

    for (const text of ['ok', 'next', 'yes', 'can we drop the password check?', 'drop bad-password-rejected']) {
      await say(text);
      assert.equal(await blocked(WAIVE_CMD('bad-password-rejected')), true, text);
    }
    const note = await say('waive bad-password-rejected', 'abc');
    assert.match(note, /--confirm-ref 'learner-message-abc'/);
    assert.match(note, /Leaving part of a step out/);
    assert.equal(await blocked(WAIVE_CMD('login-works')), true, 'a different check');
    assert.equal(await blocked(`${WAIVE_CMD('bad-password-rejected')} --criterion login-works`), true, 'two checks');
    assert.equal(await bash(WAIVE_CMD('bad-password-rejected')), 'pass');
    assert.equal(await blocked("learnbuild task start --id auth-02 --confirm-ref 'x'"), true, 'a waiver is not a go-ahead');
    await say('thanks');
    assert.equal(await blocked(WAIVE_CMD('bad-password-rejected')), true, 'the permission lasts one learner message');
  });

  test('during a step, the note for other messages points to the waiver section', async () => {
    const repo = await authProject();
    await repo.updateWorkflow((s) => resolveDecision(s, { decisionId: 'auth-strategy', selection: 'sessions', confirmationRef: 'm', at: AT }));
    await repo.updateWorkflow((s) => startTask(s, { taskId: 'auth-01', authorisationRef: 'm', at: AT }));
    const note = await promptContext(JSON.stringify({ cwd: repo.paths.root, prompt: "let's leave the notes part out" }));
    assert.match(note, /Leaving part of a step out/);
    assert.match(note, /exactly "waive <check name>"/);
  });
});

describe('the skills tell the agent about waivers', () => {
  test('learn-build explains the option and may run task waive; learn-ask may not', async () => {
    const rendered = await renderTemplates();
    const build = rendered.get('skills/learn-build/SKILL.md')!;
    assert.match(build, /^allowed-tools: .*Bash\(learnbuild task waive \*\)/m);
    assert.match(build, /### Leaving part of a step out/);
    assert.match(build, /their two choices: build the dropped part after all so the check can pass, or waive the check/);
    assert.match(build, /It never counts as passed/);
    assert.match(build, /reply with exactly `waive <check id>`/);
    assert.match(build, /--replacement/);
    assert.match(build, /Leave out criteria that have been waived/);
    assert.match(rendered.get('skills/learn-ask/SKILL.md')!, /`learnbuild task waive`/);
    assert.match(await renderProjectClaudeMd(), /Never waive a check because it is failing or hard to meet/);
  });
});
