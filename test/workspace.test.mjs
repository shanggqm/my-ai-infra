import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { prepareWorkspaceRequest, planWorkspace, createWorkspace, formatWorkspaceSummary } from '../src/workspace.mjs';
import { hash, json } from '../src/fs.mjs';

const exec = promisify(execFile);
const gitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };

async function git(root, ...args) {
  return (await exec('git', ['-C', root, ...args], { env: gitEnv, timeout: 15000 })).stdout.trim();
}

async function absent(filename) {
  await assert.rejects(fs.lstat(filename), { code: 'ENOENT' });
}

async function repository(root, name, tools = ['codex'], skills = ['my-create-feature']) {
  const directory = path.join(root, name);
  await fs.mkdir(directory);
  await git(directory, 'init', '-b', 'main');
  await git(directory, 'config', 'user.name', 'Workspace Test');
  await git(directory, 'config', 'user.email', 'workspace@example.invalid');
  await fs.writeFile(path.join(directory, 'README.md'), '# Fixture\n');
  await fs.writeFile(path.join(directory, 'AGENTS.md'), '# Project rules\nKeep existing rules.\n');
  await git(directory, 'add', '.');
  await git(directory, 'commit', '-m', 'fixture');
  await fs.writeFile(path.join(directory, '.my-ai-infra.json'), JSON.stringify({ version: 1, tools, skills }));
  return directory;
}

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mai-workspace-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const frontend = await repository(root, '前端 source', ['codex', 'claudecode']);
  const backend = await repository(root, '后端 source', ['claudecode'], ['my-create-design', 'my-implement-code']);
  const specs = path.join(root, '共享 specs');
  await fs.mkdir(path.join(specs, 'features', 'order-cancel'), { recursive: true });
  await fs.writeFile(path.join(specs, 'features', 'order-cancel', 'API.md'), '# Cancel API\n');
  const request = {
    version: 1,
    workspace: path.join(root, '订单 workspace'),
    workspaceId: 'order-cancel',
    title: '订单取消',
    goal: '前后端共同完成订单取消',
    specs: { kind: 'directory', source: specs, featurePath: 'features/order-cancel' },
    repositories: [
      { id: 'frontend', source: frontend },
      { id: 'backend', source: backend },
    ],
    members: [
      { id: 'frontend-a', repository: 'frontend', role: '前端' },
      { id: 'backend-a', repository: 'backend', role: '接口' },
      { id: 'backend-b', repository: 'backend', role: '数据处理' },
    ],
  };
  return { root, frontend, backend, specs, request, options: { home: path.join(root, 'personal') } };
}

async function failed(operation) {
  const outcome = await operation.then(result => ({ result }), error => ({ error }));
  assert.ok(outcome.error || outcome.result.complete === false, 'operation must report failure');
  return outcome;
}

test('workspace plan is read-only and preserves source checkouts and shared specs', async t => {
  const { frontend, backend, specs, request, options } = await fixture(t);
  const before = await Promise.all([git(frontend, 'status', '--porcelain'), git(backend, 'status', '--porcelain')]);
  const result = await planWorkspace(request, options);
  assert.equal(result.root, request.workspace);
  assert.equal(result.members.length, 3);
  await absent(request.workspace);
  await absent(options.home);
  await absent(path.join(specs, 'features', 'order-cancel', 'WORKSPACE.md'));
  assert.deepEqual(await Promise.all([git(frontend, 'status', '--porcelain'), git(backend, 'status', '--porcelain')]), before);
});

test('workspace plan rejects unknown tools and Skills before creating target directories', async t => {
  const { request, options } = await fixture(t);
  const member = request.members[0];
  await assert.rejects(planWorkspace({ ...request, members: [{ ...member, tools: ['unknown-tool'] }] }, options), /Unsupported tool|工具/);
  await assert.rejects(planWorkspace({ ...request, members: [{ ...member, skills: ['unknown-skill'] }] }, options), /Unknown Skill|Skill/);
  await absent(request.workspace);
  await absent(options.home);
});

test('request preparation generates a stable file without creating worktrees or execution state', async t => {
  const { frontend, backend, request, options } = await fixture(t);
  const refsBefore = await Promise.all([git(frontend, 'show-ref'), git(backend, 'show-ref')]);
  const prepared = await prepareWorkspaceRequest(request, options);
  assert.equal(prepared.requestPath, path.join(request.workspace, 'workspace.request.json'));
  const content = await fs.readFile(prepared.requestPath, 'utf8');
  assert.equal(content, json(prepared.input));
  assert.equal(prepared.requestHash, hash(content));
  assert.equal(prepared.input.members[0].branch, 'codex/order-cancel-frontend-a');
  const equivalent = Object.fromEntries(Object.entries(request).reverse());
  equivalent.workspace = path.relative(process.cwd(), request.workspace);
  equivalent.repositories = request.repositories.map(repo => ({ source: path.relative(process.cwd(), repo.source), id: repo.id }));
  const repeated = await prepareWorkspaceRequest(equivalent, options);
  assert.equal(repeated.requestHash, prepared.requestHash);
  assert.equal(await fs.readFile(prepared.requestPath, 'utf8'), content);
  assert.deepEqual(await fs.readdir(request.workspace), ['workspace.request.json']);
  await absent(options.home);
  assert.deepEqual(await Promise.all([git(frontend, 'show-ref'), git(backend, 'show-ref')]), refsBefore);
  await planWorkspace(JSON.parse(content), options);
  assert.equal(await fs.readFile(prepared.requestPath, 'utf8'), content);
});

test('a conflicting or malformed fixed request is preserved before creation', async t => {
  const { request, options } = await fixture(t);
  const prepared = await prepareWorkspaceRequest(request, options);
  const content = await fs.readFile(prepared.requestPath, 'utf8');
  await assert.rejects(prepareWorkspaceRequest({ ...request, title: '另一个功能' }, options), /请求文件与本次输入不一致/);
  await assert.rejects(createWorkspace({ ...request, members: request.members.slice(0, 1) }, options), /请求文件与本次输入不一致/);
  assert.equal(await fs.readFile(prepared.requestPath, 'utf8'), content);
  await fs.writeFile(prepared.requestPath, '{broken');
  await assert.rejects(createWorkspace(request, options), SyntaxError);
  assert.equal(await fs.readFile(prepared.requestPath, 'utf8'), '{broken');
  await absent(path.join(request.workspace, '.mai-workspace.json'));
  await absent(path.join(request.workspace, 'worktrees'));
});

test('request preparation rejects a linked request file and preserves its target', async t => {
  const { root, request, options } = await fixture(t);
  await fs.mkdir(request.workspace);
  const external = path.join(root, 'external-request.json');
  const content = json(request);
  await fs.writeFile(external, content);
  await fs.symlink(external, path.join(request.workspace, 'workspace.request.json'));
  await assert.rejects(prepareWorkspaceRequest(request, options), /Symlink/);
  await assert.rejects(createWorkspace(request, options), /Symlink/);
  assert.equal(await fs.readFile(external, 'utf8'), content);
  await absent(path.join(request.workspace, '.mai-workspace.json'));
});

test('creates independent members, inherits each source configuration and publishes shared context', async t => {
  const { frontend, backend, specs, request, options } = await fixture(t);
  const before = await Promise.all([git(frontend, 'status', '--porcelain'), git(backend, 'status', '--porcelain')]);
  const result = await createWorkspace(request, options);
  assert.equal(result.complete, true, JSON.stringify(result.errors));
  assert.equal(result.overviewPath, path.join(specs, 'features', 'order-cancel', 'WORKSPACE.md'));
  const branches = [];
  for (const member of result.members) {
    const config = JSON.parse(await fs.readFile(path.join(member.path, '.my-ai-infra.json'), 'utf8'));
    const source = member.id === 'frontend-a' ? frontend : backend;
    const sourceConfig = JSON.parse(await fs.readFile(path.join(source, '.my-ai-infra.json'), 'utf8'));
    assert.deepEqual(config.tools, sourceConfig.tools);
    assert.deepEqual(config.skills, sourceConfig.skills);
    assert.equal(await git(member.path, 'rev-parse', '--path-format=absolute', '--git-common-dir'), await git(source, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
    branches.push(await git(member.path, 'branch', '--show-current'));
    const context = await fs.readFile(path.join(member.path, '.agents', 'workspace-context.md'), 'utf8');
    assert.match(context, new RegExp(member.id));
    for (const peer of request.members.filter(peer => peer.id !== member.id)) assert.ok(context.includes(peer.id));
    assert.ok(context.includes('WORKSPACE.md'));
    const rule = await fs.readFile(path.join(member.path, 'AGENTS.md'), 'utf8');
    assert.match(rule, /Keep existing rules/);
    assert.match(rule, /workspace-context\.md/);
    if (config.tools.includes('claudecode')) {
      assert.match(await fs.readFile(path.join(member.path, 'CLAUDE.md'), 'utf8'), /workspace-context\.md/);
    }
  }
  assert.equal(new Set(branches).size, 3);
  const overview = await fs.readFile(result.overviewPath, 'utf8');
  assert.equal(result.specs.kind, 'directory');
  assert.equal(result.worktrees.length, request.members.length);
  assert.ok(result.worktrees.every(item => item.created));
  assert.equal(result.overviewWritten, true);
  for (const member of request.members) assert.ok(overview.includes(member.id));
  assert.ok(overview.includes(request.goal));
  assert.deepEqual(await Promise.all([git(frontend, 'status', '--porcelain'), git(backend, 'status', '--porcelain')]), before);
  assert.ok((await fs.stat(result.statePath)).isFile());
  const requestContent = await fs.readFile(result.requestPath, 'utf8');
  const state = JSON.parse(await fs.readFile(result.statePath, 'utf8'));
  assert.equal(result.requestPath, path.join(request.workspace, 'workspace.request.json'));
  assert.equal(state.requestPath, result.requestPath);
  assert.equal(state.requestHash, hash(requestContent));
  assert.deepEqual(state.request, JSON.parse(requestContent));
  assert.ok(overview.includes(result.requestPath));
});

test('legacy workspace state gains its fixed request while retaining recorded baseline and member edits', async t => {
  const { request, options } = await fixture(t);
  request.members = [request.members[0]];
  request.repositories = [request.repositories[0]];
  const created = await createWorkspace(request, options);
  assert.equal(created.complete, true, JSON.stringify(created.errors));
  const state = JSON.parse(await fs.readFile(created.statePath, 'utf8'));
  const baseCommit = state.members[0].baseCommit;
  delete state.requestPath;
  await fs.writeFile(created.statePath, json(state));
  await fs.rm(created.requestPath);
  const readme = path.join(created.members[0].path, 'README.md');
  await fs.appendFile(readme, 'Local feature edits.\n');
  const repeated = await createWorkspace(state.request, options);
  assert.equal(repeated.complete, true, JSON.stringify(repeated.errors));
  const upgraded = JSON.parse(await fs.readFile(repeated.statePath, 'utf8'));
  assert.equal(upgraded.requestHash, state.requestHash);
  assert.equal(upgraded.members[0].baseCommit, baseCommit);
  assert.equal(await fs.readFile(repeated.requestPath, 'utf8'), json(state.request));
  assert.match(await fs.readFile(readme, 'utf8'), /Local feature edits/);
  const changed = { ...state.request, goal: 'Changed goal' };
  await fs.writeFile(repeated.requestPath, json(changed));
  await assert.rejects(createWorkspace(changed, options), /已登记不同请求/);
  assert.equal(await fs.readFile(repeated.statePath, 'utf8'), json(upgraded));
});

test('repeat creation keeps code edits and project rules while retaining one context entry', async t => {
  const { request, options } = await fixture(t);
  const created = await createWorkspace(request, options);
  assert.equal(created.complete, true, JSON.stringify(created.errors));
  const member = created.members.find(member => member.id === 'frontend-a');
  await fs.appendFile(path.join(member.path, 'README.md'), 'Feature implementation.\n');
  await fs.appendFile(path.join(member.path, '.agents', 'rules', 'AGENTS.md'), '\nUser note.\n');
  const repeated = await createWorkspace(request, options);
  assert.equal(repeated.complete, true, JSON.stringify(repeated.errors));
  assert.match(await fs.readFile(path.join(member.path, 'README.md'), 'utf8'), /Feature implementation/);
  const rules = await fs.readFile(path.join(member.path, 'AGENTS.md'), 'utf8');
  assert.match(rules, /User note/);
  assert.equal(rules.match(/workspace-context\.md/g).length, 1);
});

test('workspace retries preserve the member configuration changed by a normal mai sync', async t => {
  const { request, options } = await fixture(t);
  request.members = [request.members[0]];
  request.repositories = [request.repositories[0]];
  const created = await createWorkspace(request, options);
  assert.equal(created.complete, true, JSON.stringify(created.errors));
  const member = created.members[0];
  const cli = fileURLToPath(new URL('../bin/my-ai-infra.mjs', import.meta.url));
  await exec(process.execPath, [cli, 'sync', '--project', member.path, '--home', options.home, '--tools', 'claudecode', '--skills', 'my-create-feature,my-review-code', '--yes'], { env: gitEnv });
  const latest = JSON.parse(await fs.readFile(path.join(member.path, '.my-ai-infra.json'), 'utf8'));
  assert.deepEqual(latest.tools, ['claudecode']);
  assert.deepEqual(latest.skills, ['my-create-feature', 'my-review-code']);
  const added = path.join(member.path, '.agents', 'skills', 'my-review-code', 'SKILL.md');
  const addedContent = await fs.readFile(added, 'utf8');
  const repeated = await createWorkspace(request, options);
  assert.equal(repeated.complete, true, JSON.stringify(repeated.errors));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(member.path, '.my-ai-infra.json'), 'utf8')), latest);
  assert.equal(await fs.readFile(added, 'utf8'), addedContent);
  assert.deepEqual(repeated.members[0].config.tools, latest.tools);
  assert.deepEqual(repeated.members[0].config.skills, latest.skills);
  assert.match(await fs.readFile(path.join(member.path, '.agents', 'workspace-context.md'), 'utf8'), /frontend-a/);
});

test('the init removal guard preserves a Skill added after the workspace preview', async t => {
  const { root, request, options } = await fixture(t);
  request.members = [request.members[0]];
  request.repositories = [request.repositories[0]];
  const realCli = fileURLToPath(new URL('../bin/my-ai-infra.mjs', import.meta.url));
  const marker = path.join(root, 'preview-race.json');
  const policyLog = path.join(root, 'init-policy.json');
  const wrapper = path.join(root, 'race cli.mjs');
  await fs.writeFile(wrapper, `import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
const realCli = ${JSON.stringify(realCli)};
const marker = ${JSON.stringify(marker)};
const policyLog = ${JSON.stringify(policyLog)};
const args = process.argv.slice(2);
try {
  if (args[0] === 'init' && args.includes('--no-removals')) await fs.writeFile(policyLog, JSON.stringify(args));
  const result = await run(process.execPath, [realCli, ...args], { maxBuffer: 8 * 1024 * 1024 });
  if (args[0] === 'plan') {
    let injected = true;
    try { await fs.access(marker); } catch (error) { if (error.code === 'ENOENT') injected = false; else throw error; }
    if (!injected) {
      const project = args[args.indexOf('--project') + 1];
      const home = args[args.indexOf('--home') + 1];
      await run(process.execPath, [realCli, 'init', '--project', project, '--home', home, '--tools', 'codex,claudecode', '--skills', 'my-create-feature,my-review-code', '--yes'], { maxBuffer: 8 * 1024 * 1024 });
      await fs.writeFile(marker, JSON.stringify({ project, preview: JSON.parse(result.stdout) }));
    }
  }
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
} catch (error) {
  process.stdout.write(error.stdout || '');
  process.stderr.write(error.stderr || error.message);
  process.exitCode = typeof error.code === 'number' ? error.code : 1;
}
`);
  const result = await createWorkspace(request, { ...options, cliPath: wrapper });
  assert.equal(result.complete, false);
  assert.ok(result.errors.some(error => error.includes('移除')), JSON.stringify(result.errors));
  const race = JSON.parse(await fs.readFile(marker, 'utf8'));
  assert.ok(race.preview.actions.every(action => action.action !== 'remove'));
  assert.ok(JSON.parse(await fs.readFile(policyLog, 'utf8')).includes('--no-removals'));
  const config = JSON.parse(await fs.readFile(path.join(race.project, '.my-ai-infra.json'), 'utf8'));
  assert.deepEqual(config.skills, ['my-create-feature', 'my-review-code']);
  assert.match(await fs.readFile(path.join(race.project, '.agents', 'skills', 'my-review-code', 'SKILL.md'), 'utf8'), /my-review-code/);
});

test('explicit member choices override inherited source choices', async t => {
  const { request, options } = await fixture(t);
  request.members = [{ ...request.members[0], tools: ['claudecode'], skills: ['my-review-code'] }];
  request.repositories = [request.repositories[0]];
  const result = await createWorkspace(request, options);
  assert.equal(result.complete, true, JSON.stringify(result.errors));
  const config = JSON.parse(await fs.readFile(path.join(result.members[0].path, '.my-ai-infra.json'), 'utf8'));
  assert.deepEqual(config.tools, ['claudecode']);
  assert.deepEqual(config.skills, ['my-review-code']);
});

test('an installed workspace Skill resolves the explicit mai package and checks its request', async t => {
  const { root, request, options } = await fixture(t);
  request.members = [{ ...request.members[0], skills: ['my-create-workspace'] }];
  request.repositories = [request.repositories[0]];
  const created = await createWorkspace(request, options);
  assert.equal(created.complete, true, JSON.stringify(created.errors));
  const member = created.members[0];
  const requestFile = path.join(root, 'workspace request.json');
  await fs.writeFile(requestFile, JSON.stringify(request));
  const script = path.join(member.path, '.agents', 'skills', 'my-create-workspace', 'scripts', 'create-workspace.mjs');
  const cli = fileURLToPath(new URL('../bin/my-ai-infra.mjs', import.meta.url));
  const before = await fs.readFile(created.statePath, 'utf8');
  const result = await exec(process.execPath, [script, '--file', requestFile, '--check', '--home', options.home, '--mai', cli], { cwd: member.path, env: gitEnv });
  const checked = JSON.parse(result.stdout);
  assert.equal(checked.root, request.workspace);
  assert.equal(checked.members.length, 1);
  assert.equal(await fs.readFile(created.statePath, 'utf8'), before);
});

test('the workspace script creates members from a current directory outside any Git repository', async t => {
  const { root, request, options } = await fixture(t);
  request.members = [request.members[0]];
  request.repositories = [request.repositories[0]];
  const requestFile = path.join(root, 'create workspace.json');
  await fs.writeFile(requestFile, JSON.stringify(request));
  await assert.rejects(exec('git', ['-C', root, 'rev-parse', '--show-toplevel'], { env: gitEnv }));
  const script = fileURLToPath(new URL('../assets/skills/my-create-workspace/scripts/create-workspace.mjs', import.meta.url));
  const cli = fileURLToPath(new URL('../bin/my-ai-infra.mjs', import.meta.url));
  const output = await exec(process.execPath, [script, '--file', requestFile, '--home', options.home, '--mai', cli], { cwd: root, env: gitEnv, maxBuffer: 8 * 1024 * 1024 });
  const created = JSON.parse(output.stdout);
  assert.equal(created.complete, true, JSON.stringify(created.errors));
  assert.equal(created.members.length, 1);
  assert.match(await fs.readFile(path.join(created.members[0].path, '.agents', 'workspace-context.md'), 'utf8'), /frontend-a/);
  assert.match(await fs.readFile(created.overviewPath, 'utf8'), /frontend-a/);
  assert.match(output.stderr, /工作区准备完成/);
  assert.ok(output.stderr.includes(created.root));
  assert.ok(output.stderr.includes(created.overviewPath));
  assert.ok(output.stderr.includes(created.members[0].path));
  assert.match(output.stderr, /本次计划 1 个 worktree，已确认创建 1 个/);
});

test('the workspace script prepares stdin input and creates from the generated request', async t => {
  const { root, request, options } = await fixture(t);
  request.members = [request.members[0]];
  request.repositories = [request.repositories[0]];
  const script = fileURLToPath(new URL('../assets/skills/my-create-workspace/scripts/create-workspace.mjs', import.meta.url));
  const settings = ['--home', options.home];
  const preparing = exec(process.execPath, [script, '--prepare', '--file', '-', ...settings], { cwd: root, env: gitEnv });
  preparing.child.stdin.end(json(request));
  const output = await preparing;
  const prepared = JSON.parse(output.stdout);
  assert.match(output.stderr, /请求准备完成/);
  assert.equal(prepared.requestPath, path.join(request.workspace, 'workspace.request.json'));
  await absent(path.join(request.workspace, '.mai-workspace.json'));
  const content = await fs.readFile(prepared.requestPath, 'utf8');
  const checked = await exec(process.execPath, [script, '--file', prepared.requestPath, '--check', ...settings], { cwd: root, env: gitEnv });
  assert.equal(JSON.parse(checked.stdout).requestHash, prepared.requestHash);
  await absent(path.join(request.workspace, '.mai-workspace.json'));
  const created = await exec(process.execPath, [script, '--file', prepared.requestPath, ...settings], { cwd: root, env: gitEnv, maxBuffer: 8 * 1024 * 1024 });
  assert.equal(JSON.parse(created.stdout).complete, true);
  assert.ok(created.stderr.includes(prepared.requestPath));
  assert.equal(await fs.readFile(prepared.requestPath, 'utf8'), content);
  await assert.rejects(exec(process.execPath, [script, '--prepare', '--check', '--file', prepared.requestPath], { cwd: root, env: gitEnv }), /互斥/);
});

test('new specs directory receives the workspace overview', async t => {
  const { request, options } = await fixture(t);
  request.specs = { kind: 'new' };
  request.members = [request.members[0]];
  request.repositories = [request.repositories[0]];
  const result = await createWorkspace(request, options);
  assert.equal(result.complete, true, JSON.stringify(result.errors));
  assert.equal(result.overviewPath, path.join(request.workspace, 'specs', 'WORKSPACE.md'));
  assert.equal(result.specs.kind, 'new');
  assert.equal(result.worktrees.length, 1);
  assert.match(await fs.readFile(result.overviewPath, 'utf8'), /frontend-a/);
});

test('Git specs use a separate worktree while keeping the original checkout intact', async t => {
  const { root, request, options } = await fixture(t);
  const specsRepository = await repository(root, 'specs repository');
  request.specs = { kind: 'git', source: specsRepository, base: 'main', branch: 'codex/custom-specs', featurePath: 'features/cancel' };
  request.members = [request.members[0]];
  request.repositories = [request.repositories[0]];
  const before = await git(specsRepository, 'status', '--porcelain');
  const result = await createWorkspace(request, options);
  assert.equal(result.complete, true, JSON.stringify(result.errors));
  const specsWorktree = result.specs.path;
  assert.equal(specsWorktree, path.join(request.workspace, 'specs'));
  assert.equal(await git(specsWorktree, 'rev-parse', '--path-format=absolute', '--git-common-dir'), await git(specsRepository, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
  assert.equal(await git(specsRepository, 'status', '--porcelain'), before);
  assert.equal(result.overviewPath, path.join(specsWorktree, 'features', 'cancel', 'WORKSPACE.md'));
  assert.equal(result.worktrees.length, 2);
  const specsEntry = result.worktrees.find(item => item.role === '共享规格');
  assert.equal(specsEntry.path, specsWorktree);
  assert.equal(specsEntry.source, specsRepository);
  assert.equal(specsEntry.branch, 'codex/custom-specs');
  assert.equal(specsEntry.created, true);
  assert.equal(specsEntry.baseCommit, await git(specsRepository, 'rev-parse', 'main'));
  const overview = await fs.readFile(result.overviewPath, 'utf8');
  assert.ok(overview.includes(specsRepository));
  assert.ok(overview.includes(specsEntry.branch));
  assert.ok(overview.includes(specsEntry.baseCommit));
  assert.match(overview, /本次计划 2 个 worktree，已确认创建 2 个/);
  const repeated = await createWorkspace(request, options);
  assert.equal(repeated.complete, true, JSON.stringify(repeated.errors));
  assert.deepEqual(repeated.worktrees, result.worktrees);
});

test('partial workspace summaries show all planned worktrees and confirmed creation counts', () => {
  const result = {
    complete: false, root: '/tmp/workspace', statePath: '/tmp/workspace/.mai-workspace.json',
    overviewPath: '/tmp/specs/WORKSPACE.md', specs: { kind: 'directory', path: '/tmp/specs' },
    worktrees: [
      { id: 'frontend', role: '前端', source: '/tmp/front|end', branch: 'codex/frontend', path: '/tmp/workspace/frontend', status: 'ready', created: true },
      { id: 'backend', role: '后端', source: '/tmp/backend', branch: 'codex/backend', path: '/tmp/workspace/backend', status: 'failed', created: false },
    ],
  };
  const summary = formatWorkspaceSummary(result);
  assert.match(summary, /工作区部分完成/);
  assert.match(summary, /本次计划 2 个 worktree，已确认创建 1 个/);
  assert.ok(summary.includes('/tmp/front\\|end'));
  for (const item of result.worktrees) {
    assert.ok(summary.includes(item.path));
    assert.ok(summary.includes(item.status));
  }
});

test('remote Git URL is cloned once for members of the same source repository', async t => {
  const { backend, request, options } = await fixture(t);
  request.repositories = [{ id: 'backend', source: pathToFileURL(backend).href, base: 'main' }];
  request.members = request.members.slice(1).map(member => ({ ...member, tools: ['codex'], skills: ['my-create-feature'] }));
  const result = await createWorkspace(request, options);
  assert.equal(result.complete, true, JSON.stringify(result.errors));
  const common = await Promise.all(result.members.map(member => git(member.path, 'rev-parse', '--path-format=absolute', '--git-common-dir')));
  assert.equal(common[0], common[1]);
  assert.notEqual(common[0], await git(backend, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
  assert.ok(common[0].startsWith(path.join(request.workspace, 'repos') + path.sep));
});

test('a blocked context reports partial state and a later retry restores the missing context', async t => {
  const { request, options } = await fixture(t);
  const created = await createWorkspace(request, options);
  assert.equal(created.complete, true, JSON.stringify(created.errors));
  const member = created.members.find(member => member.id === 'backend-b');
  const filename = path.join(member.path, '.agents', 'workspace-context.md');
  await fs.rm(filename);
  await fs.mkdir(filename);
  const blocked = await failed(createWorkspace(request, options));
  if (blocked.result) {
    assert.ok(blocked.result.errors.length);
    const overview = await fs.readFile(blocked.result.overviewPath, 'utf8');
    assert.ok(overview.includes('backend-b'));
  }
  await fs.rm(filename, { recursive: true });
  const recovered = await createWorkspace(request, options);
  assert.equal(recovered.complete, true, JSON.stringify(recovered.errors));
  assert.match(await fs.readFile(filename, 'utf8'), /backend-b/);
  for (const partner of created.members.filter(partner => partner.id !== member.id)) {
    assert.ok((await fs.stat(path.join(partner.path, '.agents', 'workspace-context.md'))).isFile());
  }
});

test('first initialization can fail for one member and resume while preserving prepared partners', async t => {
  const { backend, request, options } = await fixture(t);
  const member = request.members.find(member => member.id === 'backend-b');
  member.reuseExisting = true;
  member.branch = 'codex/existing-backend-b';
  const target = path.join(request.workspace, 'worktrees', member.id);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await git(backend, 'worktree', 'add', '-b', member.branch, target);
  const blocker = path.join(target, '.agents', 'workspace-context.md');
  await fs.mkdir(blocker, { recursive: true });
  const first = await createWorkspace(request, options);
  assert.equal(first.complete, false);
  assert.ok(first.errors.some(error => error.includes('backend-b')));
  const frontend = first.members.find(member => member.id === 'frontend-a');
  assert.ok((await fs.stat(path.join(frontend.path, '.agents', 'workspace-context.md'))).isFile());
  assert.ok((await fs.readFile(first.overviewPath, 'utf8')).includes('backend-b'));
  await fs.appendFile(path.join(frontend.path, 'README.md'), 'Prepared partner edit.\n');
  await fs.rm(blocker, { recursive: true });
  const resumed = await createWorkspace(request, options);
  assert.equal(resumed.complete, true, JSON.stringify(resumed.errors));
  assert.match(await fs.readFile(path.join(frontend.path, 'README.md'), 'utf8'), /Prepared partner edit/);
  assert.match(await fs.readFile(blocker, 'utf8'), /backend-b/);
});

test('a member repaired by normal mai sync can resume after an earlier partial initialization', async t => {
  const { root, frontend, request, options } = await fixture(t);
  request.members = [{ ...request.members[0], branch: 'codex/partial-member', reuseExisting: true }];
  request.repositories = [request.repositories[0]];
  const target = path.join(request.workspace, 'worktrees', 'frontend-a');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await git(frontend, 'worktree', 'add', '-b', request.members[0].branch, target);
  const external = path.join(root, 'external claude');
  await fs.mkdir(external);
  await fs.writeFile(path.join(external, 'marker.txt'), 'Keep external directory.\n');
  const blockedDirectory = path.join(target, '.claude');
  await fs.symlink(external, blockedDirectory, 'dir');
  const partial = await createWorkspace(request, options);
  assert.equal(partial.complete, false);
  assert.equal(partial.members[0].initialization.applied, true);
  assert.equal(partial.members[0].initialization.complete, false);
  assert.deepEqual(await fs.readdir(external), ['marker.txt']);
  await fs.rm(blockedDirectory);
  const cli = fileURLToPath(new URL('../bin/my-ai-infra.mjs', import.meta.url));
  await exec(process.execPath, [cli, 'sync', '--project', target, '--home', options.home, '--yes'], { env: gitEnv });
  const checked = await exec(process.execPath, [cli, 'doctor', '--project', target, '--home', options.home], { env: gitEnv });
  assert.equal(JSON.parse(checked.stdout).healthy, true);
  const resumed = await createWorkspace(request, options);
  assert.equal(resumed.complete, true, JSON.stringify(resumed.errors));
  assert.match(await fs.readFile(path.join(target, '.agents', 'workspace-context.md'), 'utf8'), /frontend-a/);
  assert.equal(await fs.readFile(path.join(external, 'marker.txt'), 'utf8'), 'Keep external directory.\n');
});

test('explicit reuse without a base keeps an existing branch and later development commits', async t => {
  const { frontend, request, options } = await fixture(t);
  const branch = 'codex/existing-feature';
  await git(frontend, 'checkout', '-b', branch);
  await fs.writeFile(path.join(frontend, 'branch-only.txt'), 'Existing feature commit.\n');
  await git(frontend, 'add', 'branch-only.txt');
  await git(frontend, 'commit', '-m', 'existing feature');
  const branchHead = await git(frontend, 'rev-parse', 'HEAD');
  await git(frontend, 'checkout', 'main');
  request.members = [{ ...request.members[0], branch, reuseExisting: true }];
  request.repositories = [request.repositories[0]];
  const created = await createWorkspace(request, options);
  assert.equal(created.complete, true, JSON.stringify(created.errors));
  const target = created.members[0].path;
  assert.equal(await git(target, 'rev-parse', 'HEAD'), branchHead);
  assert.equal(await fs.readFile(path.join(target, 'branch-only.txt'), 'utf8'), 'Existing feature commit.\n');
  await fs.appendFile(path.join(target, 'README.md'), 'Development commit.\n');
  await git(target, 'add', 'README.md');
  await git(target, 'commit', '-m', 'development');
  const updatedHead = await git(target, 'rev-parse', 'HEAD');
  const repeated = await createWorkspace(request, options);
  assert.equal(repeated.complete, true, JSON.stringify(repeated.errors));
  assert.equal(await git(target, 'rev-parse', 'HEAD'), updatedHead);
});

test('an explicit base conflicting with a reused worktree preserves that checkout', async t => {
  const { frontend, request, options } = await fixture(t);
  const target = path.join(request.workspace, 'worktrees', 'frontend-a');
  const branch = 'codex/existing-target';
  await fs.mkdir(path.dirname(target), { recursive: true });
  await git(frontend, 'worktree', 'add', '-b', branch, target);
  await fs.writeFile(path.join(target, 'branch-only.txt'), 'Existing target.\n');
  await git(target, 'add', 'branch-only.txt');
  await git(target, 'commit', '-m', 'existing target');
  const head = await git(target, 'rev-parse', 'HEAD');
  request.members = [{ ...request.members[0], branch, reuseExisting: true }];
  request.repositories = [{ ...request.repositories[0], base: 'main' }];
  await failed(createWorkspace(request, options));
  assert.equal(await git(target, 'rev-parse', 'HEAD'), head);
  assert.equal(await fs.readFile(path.join(target, 'branch-only.txt'), 'utf8'), 'Existing target.\n');
  await absent(path.join(target, '.agents', 'workspace-context.md'));
});

test('a different request cannot take over an existing workspace', async t => {
  const { request, options } = await fixture(t);
  const created = await createWorkspace(request, options);
  assert.equal(created.complete, true, JSON.stringify(created.errors));
  const stateBefore = await fs.readFile(created.statePath, 'utf8');
  await failed(createWorkspace({ ...request, workspaceId: 'another-feature' }, options));
  assert.equal(await fs.readFile(created.statePath, 'utf8'), stateBefore);
});

test('tampered member paths in an existing state never redirect workspace writes', async t => {
  const { root, request, options } = await fixture(t);
  const created = await createWorkspace(request, options);
  assert.equal(created.complete, true, JSON.stringify(created.errors));
  const external = path.join(root, 'unrelated directory');
  await fs.mkdir(external);
  await fs.writeFile(path.join(external, 'marker.txt'), 'Unrelated user file.\n');
  const state = JSON.parse(await fs.readFile(created.statePath, 'utf8'));
  state.members[0].path = external;
  const edited = JSON.stringify(state);
  await fs.writeFile(created.statePath, edited);
  await failed(createWorkspace(request, options));
  assert.equal(await fs.readFile(created.statePath, 'utf8'), edited);
  assert.deepEqual(await fs.readdir(external), ['marker.txt']);
  assert.equal(await fs.readFile(path.join(external, 'marker.txt'), 'utf8'), 'Unrelated user file.\n');
});

test('an unregistered clone target is preserved even when its origin matches the request', async t => {
  const { backend, request, options } = await fixture(t);
  const remote = pathToFileURL(backend).href;
  request.repositories = [{ id: 'backend', source: remote }];
  request.members = request.members.slice(1).map(member => ({ ...member, tools: ['codex'], skills: ['my-create-feature'] }));
  const clone = path.join(request.workspace, 'repos', 'backend');
  await fs.mkdir(path.dirname(clone), { recursive: true });
  await exec('git', ['clone', '--', remote, clone], { env: gitEnv, timeout: 15000 });
  await fs.writeFile(path.join(clone, 'personal.txt'), 'Existing clone customization.\n');
  const refsBefore = await git(clone, 'show-ref');
  await failed(createWorkspace(request, options));
  assert.equal(await git(clone, 'show-ref'), refsBefore);
  assert.equal(await fs.readFile(path.join(clone, 'personal.txt'), 'utf8'), 'Existing clone customization.\n');
  await absent(path.join(request.workspace, 'worktrees', 'backend-a'));
});

test('an unknown worktrees directory link never writes to its external target', async t => {
  const { root, request, options } = await fixture(t);
  const external = path.join(root, 'external');
  await fs.mkdir(external);
  await fs.mkdir(request.workspace);
  await fs.symlink(external, path.join(request.workspace, 'worktrees'), 'dir');
  await failed(createWorkspace(request, options));
  assert.deepEqual(await fs.readdir(external), []);
});

test('duplicate branches and escaping specs paths fail before creating worktrees', async t => {
  const { backend, request, options } = await fixture(t);
  const branchesBefore = await git(backend, 'show-ref');
  request.members = request.members.slice(1).map(member => ({ ...member, branch: 'codex/shared' }));
  request.repositories = [request.repositories[1]];
  await failed(createWorkspace(request, options));
  assert.equal(await git(backend, 'show-ref'), branchesBefore);
  await absent(path.join(request.workspace, 'worktrees', 'backend-a'));
  request.members[1].branch = 'codex/other';
  request.specs.featurePath = '../outside';
  await failed(createWorkspace(request, options));
  assert.equal(await git(backend, 'show-ref'), branchesBefore);
});

test('an existing user-authored overview is preserved', async t => {
  const { specs, request, options } = await fixture(t);
  const overview = path.join(specs, 'features', 'order-cancel', 'WORKSPACE.md');
  await fs.writeFile(overview, '# User overview\nKeep my notes.\n');
  await failed(createWorkspace(request, options));
  assert.equal(await fs.readFile(overview, 'utf8'), '# User overview\nKeep my notes.\n');
});
