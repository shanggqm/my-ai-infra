import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { hash, json, locked, read, safe, stat, write } from './fs.mjs';
import { PACKAGE, personalHome, skillName, config as validateConfig, defaults } from './store.mjs';
import { RULES } from './rules.mjs';
import { canonicalTool } from './tool-adapters.mjs';

const exec = promisify(execFile);
const STATE = '.mai-workspace.json';
const REQUEST = 'workspace.request.json';
const CONTEXT = '.agents/workspace-context.md';
const markers = kind => [`<!-- mai-workspace:${kind}:start -->`, `<!-- mai-workspace:${kind}:end -->`];
const conflict = message => Object.assign(Error(message), { exitCode: 2 });
const remoteSource = source => /^(?:https?:\/\/|ssh:\/\/|file:\/\/|[^\s/@]+@[^\s/:]+:)/.test(source);
const inside = (root, target) => target === root || target.startsWith(root + path.sep);
const expand = value => path.resolve(value === '~' ? os.homedir() : value.startsWith('~/') ? path.join(os.homedir(), value.slice(2)) : value);

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(`${label} 必须是对象`);
}
function text(value, label) {
  if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f\x7f]/.test(value)) throw Error(`${label} 需要非空文本且不能包含控制字符`);
  return value.trim();
}
function source(value) {
  const result = text(value, '仓库或资料来源');
  if (result.startsWith('-')) throw Error('来源不能以 - 开头');
  if (!remoteSource(result)) return expand(result);
  if (/^https?:\/\//.test(result)) {
    const url = new URL(result);
    if (url.username || url.password || url.search || url.hash) throw Error('Git URL 请使用无内嵌认证信息的地址');
  }
  return result;
}
function names(values, label) {
  if (values === undefined) return undefined;
  if (!Array.isArray(values) || !values.length) throw Error(`${label} 需要非空数组`);
  return [...new Set(values.map(value => text(value, label)))];
}
function relative(value, label) {
  if (!value) return '';
  const result = text(value, label);
  if (path.isAbsolute(result) || result.includes('\\') || result.split('/').some(part => !part || part === '.' || part === '..')) throw Error(`${label} 需要根目录内的相对路径`);
  return result;
}
function normalize(input) {
  object(input, '请求');
  if (input.version !== 1) throw Error('workspace 请求 version 必须为 1');
  const workspaceId = skillName(text(input.workspaceId, 'workspaceId'));
  object(input.specs, 'specs');
  const specs = { ...(input.specs.kind ? { kind: input.specs.kind } : {}), featurePath: relative(input.specs.featurePath, 'specs.featurePath'),
    ...(input.specs.base ? { base: text(input.specs.base, 'specs.base') } : {}), ...(input.specs.branch ? { branch: text(input.specs.branch, 'specs.branch') } : {}) };
  if (specs.kind && !['directory', 'git', 'new'].includes(specs.kind)) throw Error('specs.kind 必须为 directory、git 或 new');
  if (specs.kind !== 'new') specs.source = source(input.specs.source);
  if (!Array.isArray(input.repositories) || !input.repositories.length || !Array.isArray(input.members) || !input.members.length) throw Error('需要 repositories 和 members 清单');
  const repositories = input.repositories.map(repo => {
    object(repo, 'repository');
    return { id: skillName(repo.id), source: source(repo.source), ...(repo.base ? { base: text(repo.base, 'base') } : {}) };
  });
  const ids = new Set(repositories.map(repo => repo.id));
  if (ids.size !== repositories.length) throw Error('repository id 重复');
  const members = input.members.map(member => {
    object(member, 'member');
    if (!ids.has(member.repository)) throw Error(`未知 repository：${member.repository}`);
    if (member.reuseExisting !== undefined && typeof member.reuseExisting !== 'boolean') throw Error('reuseExisting 必须是布尔值');
    return { id: skillName(member.id), repository: member.repository, role: member.role ? text(member.role, 'role') : member.id,
      branch: member.branch ? text(member.branch, 'branch') : `codex/${workspaceId}-${member.id}`,
      ...(member.tools ? { tools: names(member.tools, 'tools') } : {}), ...(member.skills ? { skills: names(member.skills, 'skills') } : {}),
      ...(member.reuseExisting ? { reuseExisting: true } : {}) };
  });
  if (new Set(members.map(member => member.id)).size !== members.length) throw Error('member id 重复');
  return { version: 1, workspace: expand(text(input.workspace, 'workspace')), workspaceId, title: text(input.title, 'title'), goal: text(input.goal, 'goal'),
    specs, repositories, members, ...(input.tools ? { tools: names(input.tools, 'tools') } : {}), ...(input.skills ? { skills: names(input.skills, 'skills') } : {}) };
}

// Resolve existing ancestors so system aliases such as /tmp do not reach the Git helper.
async function canonical(target) {
  let ancestor = target;
  const tail = [];
  while (!(await stat(ancestor))) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw Error(`无法解析目录：${target}`);
    tail.unshift(path.basename(ancestor)); ancestor = parent;
  }
  if ((await stat(ancestor)).isSymbolicLink()) throw conflict(`目标是软链接：${ancestor}`);
  if (!(await stat(ancestor)).isDirectory()) throw conflict(`父路径不是目录：${ancestor}`);
  return path.join(await fs.realpath(ancestor), ...tail);
}
async function command(bin, args, cwd) {
  try { return { ...(await exec(bin, args, { cwd, timeout: 120000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })), code: 0 }; }
  catch (error) {
    if (typeof error.code !== 'number') throw error;
    return { stdout: error.stdout || '', stderr: error.stderr || '', code: error.code };
  }
}
async function git(cwd, ...args) {
  const result = await command('git', ['-C', cwd, ...args]);
  if (result.code) throw Error(result.stderr.trim() || `Git 执行失败：${args[0]}`);
  return result.stdout.trim();
}
async function cli(cliPath, home, operation, project, args = []) {
  const result = await command(process.execPath, [cliPath, operation, '--project', project, '--home', home, ...args]);
  let value;
  try { value = JSON.parse(result.stdout); }
  catch { throw Error(result.stderr.trim() || `mai ${operation} 未返回有效结果`); }
  if (result.code && !(result.code === 2 && operation === 'init' && value.applied) && !(result.code === 1 && operation === 'doctor' && value.healthy === false)) throw Error(result.stderr.trim() || `mai ${operation} 失败`);
  return value;
}
async function repositoryInfo(directory) {
  const root = await fs.realpath(await git(directory, 'rev-parse', '--show-toplevel'));
  const common = await fs.realpath(await git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
  return { root, common, head: await git(root, 'rev-parse', '--verify', 'HEAD^{commit}') };
}
async function inventory(directory) {
  const result = await command('git', ['-C', directory, 'worktree', 'list', '--porcelain', '-z']);
  if (result.code) throw Error('Git 需要支持 worktree list --porcelain -z，请检查当前 Git 可执行文件');
  const entries = [];
  for (const field of result.stdout.split('\0')) {
    if (field.startsWith('worktree ')) entries.push({ path: field.slice(9) });
    if (field.startsWith('branch ')) entries.at(-1).branch = field.slice(7).replace(/^refs\/heads\//, '');
  }
  return entries;
}
async function validateBranch(branch) {
  const result = await command('git', ['check-ref-format', `refs/heads/${branch}`]);
  if (branch.startsWith('-') || result.code) throw Error(`无效分支：${branch}`);
}
function configArgs(config) {
  return ['--tools', config.tools.join(','), '--skills', config.skills.join(','), '--yes'];
}
function settings(input, member, base) {
  return { version: 1, tools: (member.tools || input.tools || base.tools).map(canonicalTool), skills: member.skills || input.skills || base.skills };
}
async function stateAt(root) {
  const content = await read(root, STATE);
  if (content === null) return { state: null, content };
  const state = JSON.parse(content);
  if (state.version !== 1 || state.root !== root || !Array.isArray(state.members) || !Array.isArray(state.repositories)) throw conflict('workspace 登记损坏，请核对现有清单');
  return { state, content };
}

export async function planWorkspace(request, options = {}) {
  const input = normalize(request);
  const root = await canonical(input.workspace), home = await canonical(expand(options.home || personalHome()));
  if (inside(root, home) || inside(home, root)) throw Error('workspace 与个人库不能互相嵌套');
  input.workspace = root;
  const packageRoot = options.packageRoot || PACKAGE;
  const cliPath = options.cliPath || path.join(packageRoot, 'bin/my-ai-infra.mjs');
  const existing = await stateAt(root);
  const requestHash = hash(json(input));
  if (existing.state && (existing.state.requestHash !== requestHash || existing.state.home !== home)) throw conflict('该 workspace 已登记不同请求或个人库，请核对原清单');
  const requestPath = await safe(root, REQUEST);
  const requestContent = await read(root, REQUEST);
  if (requestContent !== null) {
    const saved = normalize(JSON.parse(requestContent));
    saved.workspace = await canonical(saved.workspace);
    if (hash(json(saved)) !== requestHash) throw conflict(`请求文件与本次输入不一致，请核对 ${requestPath}`);
  }
  const repositories = [];
  for (const repo of input.repositories) {
    const saved = existing.state?.repositories.find(item => item.id === repo.id);
    if (existing.state && (!saved || saved.source !== repo.source)) throw conflict(`仓库登记与请求不一致：${repo.id}`);
    let info, config, baseCommit;
    if (!remoteSource(repo.source)) {
      info = await repositoryInfo(repo.source);
      await inventory(info.root);
      baseCommit = repo.base ? await git(info.root, 'rev-parse', '--verify', '--end-of-options', `${repo.base}^{commit}`) : info.head;
      config = await cli(cliPath, home, 'config', info.root);
    } else {
      const first = input.repositories.find(item => item.source === repo.source);
      const destination = await safe(root, `repos/${first.id}`);
      if (await stat(destination) && !existing.state) throw conflict(`克隆目标已有内容：${destination}`);
      if (saved?.root && saved.root !== destination) throw conflict(`仓库来源目录登记已变化：${repo.id}`);
    }
    repositories.push({ ...repo, ...info, ...(baseCommit ? { baseCommit } : {}), ...(config ? { config } : {}) });
  }
  const members = [];
  const used = new Set();
  for (const member of input.members) {
    await validateBranch(member.branch);
    const repo = repositories.find(item => item.id === member.repository);
    const key = `${repo.common || repo.source}\0${member.branch}`;
    if (used.has(key)) throw conflict(`同一仓库不能同时检出同一分支：${member.branch}`);
    used.add(key);
    const target = await safe(root, `worktrees/${member.id}`);
    if (repo.root && (inside(repo.root, target) || inside(target, repo.root))) throw conflict('worktree 与来源仓库不能互相嵌套');
    const record = existing.state?.members.find(item => item.id === member.id);
    if (existing.state && (!record || record.path !== target || record.repository !== member.repository || record.branch !== member.branch)) throw conflict(`成员登记与请求不一致：${member.id}`);
    if (await stat(target)) {
      if (!record && !member.reuseExisting) throw conflict(`成员目标已存在：${target}`);
      if (!repo.root && !record) throw conflict('复用远程来源的现有 worktree 需要已登记的 workspace');
      const actual = await repositoryInfo(target);
      if (repo.common && actual.common !== repo.common || await git(target, 'branch', '--show-current') !== member.branch) throw conflict(`成员 Git 来源或分支不一致：${member.id}`);
      if (!record && repo.base && actual.head !== repo.baseCommit) throw conflict(`已有 worktree 与显式 base 不一致：${member.id}`);
    }
    if (repo.root) {
      const entries = await inventory(repo.root);
      const occupied = entries.find(entry => entry.branch === member.branch);
      if (occupied && path.resolve(occupied.path) !== target) throw conflict(`分支已在其他 worktree 检出：${member.branch}`);
      const branch = await command('git', ['-C', repo.root, 'rev-parse', '--verify', `refs/heads/${member.branch}^{commit}`]);
      if (!branch.code && !record && !member.reuseExisting) throw conflict(`目标分支已存在：${member.branch}`);
      if (!branch.code && !record && member.reuseExisting && repo.base && branch.stdout.trim() !== repo.baseCommit) throw conflict(`已有分支与显式 base 不一致：${member.branch}`);
    }
    let selected;
    if (record?.initialization?.applied) {
      const current = await cli(cliPath, home, 'config', target);
      selected = await validateConfig({ version: 1, tools: current.tools, skills: current.skills }, home);
    } else if (record?.config || repo.config) selected = await validateConfig(record?.config || settings(input, member, repo.config), home);
    else if (member.tools || member.skills || input.tools || input.skills) await validateConfig(settings(input, member, await defaults(home)), home);
    members.push({ ...member, path: target, ...(selected ? { config: selected } : {}) });
  }
  if (existing.state && (existing.state.members.length !== members.length || existing.state.repositories.length !== repositories.length)) throw conflict('workspace 成员或仓库登记数量已变化');
  let kind = input.specs.kind, sourceChanges;
  if (!kind) {
    kind = remoteSource(input.specs.source) ? 'git' : 'directory';
    if (kind === 'directory') {
      const candidate = await canonical(input.specs.source);
      const result = await command('git', ['-C', candidate, 'rev-parse', '--show-toplevel']);
      if (!result.code && await fs.realpath(result.stdout.trim()) === candidate) kind = 'git';
    }
  }
  if (kind === 'directory' && remoteSource(input.specs.source)) throw Error('directory specs 需要本地目录');
  const specsPath = kind === 'directory' ? await canonical(input.specs.source) : await safe(root, 'specs');
  if (kind === 'directory' && !(await stat(specsPath))?.isDirectory()) throw Error('共享 specs 目录不存在');
  if (inside(home, specsPath) || inside(specsPath, home)) throw Error('specs 与个人库不能互相嵌套');
  for (const member of members) if (inside(member.path, specsPath) || inside(specsPath, member.path)) throw conflict('specs 与成员目录不能互相嵌套');
  const overviewRoot = input.specs.featurePath ? await safe(specsPath, input.specs.featurePath) : specsPath;
  const overviewPath = await safe(overviewRoot, 'WORKSPACE.md');
  const overview = await read(overviewRoot, 'WORKSPACE.md');
  if (overview !== null && !existing.state?.overview && !overview.includes(`<!-- mai-workspace:id:${input.workspaceId} -->`)) throw conflict(`specs 总览已有用户文档：${overviewPath}`);
  if (kind === 'git') {
    await validateBranch(input.specs.branch || `codex/${input.workspaceId}-specs`);
    if (!remoteSource(input.specs.source)) {
      const info = await repositoryInfo(input.specs.source);
      await inventory(info.root);
      if (inside(info.root, specsPath) || inside(specsPath, info.root)) throw conflict('specs worktree 与来源仓库不能互相嵌套');
      sourceChanges = await git(info.root, 'status', '--porcelain');
    }
  }
  return { version: 1, root, workspaceId: input.workspaceId, title: input.title, goal: input.goal, home, input, requestHash, cliPath, packageRoot,
    repositories, members, specs: { ...input.specs, kind, sourceChanges, path: specsPath, overviewRoot, overviewPath },
    requestPath, requestContent, statePath: path.join(root, STATE), existing: existing.state };
}

async function saveRequest(plan) {
  const target = await safe(plan.root, REQUEST);
  if (await read(plan.root, REQUEST) !== plan.requestContent) throw conflict('workspace 请求已被其他会话修改，请重新读取');
  if (plan.requestContent !== null) return plan.requestContent;
  const content = json(plan.input);
  const temporary = await safe(plan.root, `${REQUEST}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, content, { mode: 0o600, flag: 'wx' });
    // Publish the complete file atomically, preserving a request created concurrently.
    await fs.link(temporary, target);
  } catch (error) {
    if (error.code === 'EEXIST') throw conflict(`请求文件已被其他会话创建，请重新读取 ${target}`);
    throw error;
  } finally { await fs.rm(temporary, { force: true }); }
  return content;
}

export async function prepareWorkspaceRequest(request, options = {}) {
  const checked = await planWorkspace(request, options);
  return locked(checked.root, async () => {
    const plan = await planWorkspace(request, options);
    await saveRequest(plan);
    return { version: 1, root: plan.root, requestPath: plan.requestPath, requestHash: plan.requestHash, input: plan.input };
  });
}

async function managed(root, relativePath, kind, body, expected) {
  const [start, end] = markers(kind);
  const block = `${start}\n${body.trim()}\n${end}`;
  const before = await read(root, relativePath);
  let after = block + '\n';
  if (before !== null) {
    const first = before.indexOf(start), last = before.indexOf(end);
    if (first < 0 && last < 0) {
      if (kind !== 'rules') throw conflict(`已有上下文缺少生成标记：${relativePath}`);
      after = before + (before.endsWith('\n') ? '\n' : '\n\n') + after;
    } else {
      if (first < 0 || last < first || before.indexOf(start, first + start.length) >= 0 || before.indexOf(end, last + end.length) >= 0) throw conflict(`上下文标记不完整或重复：${relativePath}`);
      const old = before.slice(first, last + end.length);
      if (old !== block && (!expected || expected !== hash(old))) throw conflict(`生成片段存在外部修改：${relativePath}`);
      after = before.slice(0, first) + block + before.slice(last + end.length);
    }
  }
  if (before !== after) {
    if (await read(root, relativePath) !== before) throw conflict(`写入前文件已变化：${relativePath}`);
    await write(root, relativePath, after);
  }
  return hash(block);
}
function quote(value) { return `'${value.replaceAll("'", "'\\''")}'`; }
function contextBody(plan, member) {
  const peers = plan.members.filter(item => item.id !== member.id).map(item => `- ${item.id}，职责为 ${item.role}，目录为 ${item.path}。`).join('\n');
  return `# 本次功能工作区\n\n共同目标为 ${plan.title}。${plan.goal}\n本成员为 ${member.id}，职责为 ${member.role}。\n\n- workspace ID 为 ${plan.workspaceId}。\n- 本成员 worktree 为 ${member.path}。\n- workspace 为 ${plan.root}。\n- 创建请求为 ${plan.requestPath}。\n- 执行登记为 ${plan.statePath}。\n- 全局 specs 为 ${plan.specs.path}。\n- 全局介绍与初始化结果为 ${plan.specs.overviewPath}。\n\n## 本次伙伴\n\n${peers || '当前仅有本成员。'}\n\n开始任务时读取本仓库规则、上述总览和本次相关全局资料，按需查看伙伴接口代码。\n在本成员 worktree 中沿原有 mai 流程维护 Feature、设计、实现和验证记录。默认写入本成员文件，公共资料按已确认职责维护。\n使用关联前核验自身目录、成员身份和资料路径，失效时报告具体位置。\n跨目录读写权限由宿主配置决定，各会话通过已落盘文件共享信息。`;
}
async function memberContext(plan, state, member) {
  member.contextHash = await managed(member.path, CONTEXT, 'context', contextBody(plan, member), member.contextHash);
  member.ruleHashes ||= {};
  const sources = new Set();
  for (const rule of RULES.filter(item => item.tools.some(tool => member.config.tools.includes(tool)))) {
    const entry = await safe(member.path, rule.entry, { leafLink: true });
    const target = await fs.realpath(entry);
    const relativePath = path.relative(member.path, target);
    await safe(member.path, relativePath);
    sources.add(relativePath);
  }
  for (const relativePath of sources) {
    member.ruleHashes[relativePath] = await managed(member.path, relativePath, 'rules',
      '## 功能工作区上下文\n\n本 worktree 的 .agents/workspace-context.md 存在时，开始相关任务先读取它及其关联的 specs 总览和资料。路径基准为本 worktree 根目录，按登记核验成员身份与伙伴路径，并沿本仓库原有 mai 流程开发。', member.ruleHashes[relativePath]);
  }
  member.context = path.join(member.path, CONTEXT);
  member.status = 'ready';
}
export function formatWorkspaceSummary(result) {
  const cell = value => String(value || '').replaceAll('|', '\\|').replaceAll('\n', ' ');
  const rows = result.worktrees.map(item => `| ${[item.id, item.role, item.source, item.branch, item.path, item.status].map(cell).join(' | ')} |`);
  const created = result.worktrees.filter(item => item.created).length;
  return `## 工作区${result.complete ? '准备完成' : '部分完成'}\n\n- workspace 目录为 ${result.root}。\n- specs 目录为 ${result.specs.path}，类型为 ${result.specs.kind}。\n- 规格总览为 ${result.overviewPath}。\n- 创建请求为 ${result.requestPath || path.join(result.root, REQUEST)}。\n- 执行登记为 ${result.statePath}。\n- 本次计划 ${result.worktrees.length} 个 worktree，已确认创建 ${created} 个。\n\n| 成员 | 职责 | 仓库来源 | 分支 | worktree 绝对路径 | 准备状态 |\n|---|---|---|---|---|---|\n${rows.join('\n')}`;
}
function overviewBody(plan, state, result) {
  const launches = state.members.map(member => {
    const repository = state.repositories.find(item => item.id === member.repository);
    const directories = [plan.specs.path, ...state.members.filter(peer => peer.id !== member.id).map(peer => peer.path)];
    const add = directories.map(directory => `--add-dir ${quote(directory)}`).join(' ');
    const commands = [];
    if (member.config?.tools.includes('codex')) commands.push(`codex --sandbox workspace-write ${add}`);
    if (member.config?.tools.includes('claudecode')) commands.push(`claude ${add}`);
    const config = member.config ? `工具为 ${member.config.tools.join('、')}，Skill 为 ${member.config.skills.join('、')}。` : '配置待读取。';
    return `### ${member.id}\n\n来源仓库为 ${repository.source}。实际 checkout 为 ${repository.root || '待读取'}。\n本成员基线提交为 ${member.baseCommit || '待读取'}。\n${config}\n\n\`\`\`bash\ncd ${quote(member.path)}\n${commands.join('\n') || '# 在此目录使用所选宿主工具启动会话'}\n\`\`\`\n\n首次任务读取 .agents/workspace-context.md、此总览及本次相关规格，确认自身职责后沿原有 mai 流程执行。`;
  });
  const specsDetails = plan.specs.kind === 'git' ? `\n\nspecs 来源 checkout 为 ${state.specs.sourceRoot || '待读取'}，基线提交为 ${state.specs.baseCommit || '待读取'}。` : '';
  return `<!-- mai-workspace:id:${plan.workspaceId} -->\n# ${plan.title} 工作区\n\n${plan.goal}\n\n${formatWorkspaceSummary(result)}${specsDetails}\n\n成员状态 ready 表示 worktree、mai 初始化和上下文检查完成。业务开发与验收结果由成员的本地 mai 流程维护。\n\n## 启动与首次任务\n\n${launches.join('\n\n')}\n\nadd-dir 会增加宿主目录权限，默认修改各自成员文件。Codex 示例采用 workspace-write。真实宿主发现尚待启动会话核对。\n\n## 问题与恢复\n\n${state.errors.length ? state.errors.map(error => `- ${error}`).join('\n') : '本次未记录初始化错误。'}\n\n创建请求记录本次准备目标，执行登记记录实际结果。使用 ${plan.requestPath} 再次执行可核验现场并继续缺失步骤。路径或身份失效时先报告差异，迁移和自动恢复按后续决定处理。`;
}

async function materializeRepository(plan, repo, state) {
  if (!remoteSource(repo.source)) return repositoryInfo(repo.source);
  const recorded = state.repositories.find(item => item.id === repo.id);
  const shared = state.repositories.find(item => item.source === repo.source && item.root);
  const first = plan.repositories.find(item => item.source === repo.source);
  const destination = await safe(plan.root, `repos/${first?.id || repo.id}`);
  if (recorded?.root && recorded.root !== destination || shared?.root && shared.root !== destination) throw conflict(`克隆目录登记已变化：${repo.id}`);
  if (await stat(destination)) {
    if (!recorded?.root && !shared && !recorded?.cloning) throw conflict(`克隆目标已有内容：${destination}`);
    if (await git(destination, 'remote', 'get-url', 'origin') !== repo.source) throw conflict(`克隆来源已变化：${destination}`);
  } else {
    const result = await command('git', ['clone', '--', repo.source, destination]);
    if (result.code) throw Error(result.stderr.trim() || `克隆失败：${repo.id}`);
  }
  return repositoryInfo(destination);
}
async function worktree(plan, sourceRoot, target, branch, baseCommit, reuseExisting) {
  const entries = await inventory(sourceRoot);
  const existing = entries.find(entry => path.resolve(entry.path) === target);
  if (await stat(target)) {
    if (!existing || existing.branch !== branch) throw conflict(`worktree 路径或登记不一致：${target}`);
    return;
  }
  if (existing) throw conflict(`Git 仍登记缺失的 worktree：${target}`);
  const helper = path.join(plan.packageRoot, 'assets/skills/my-create-worktree/scripts/create-worktree.sh');
  let helperTarget = target;
  if (process.platform === 'win32') {
    const converted = await command('bash', ['-c', 'cygpath -u -- "$1" "$2"', 'workspace-path', helper, target]);
    if (converted.code) throw Error('Windows 需要可用的 Git Bash/cygpath');
    const paths = converted.stdout.trim().split(/\r?\n/);
    helperTarget = paths[1];
    const result = await command('bash', [paths[0], '--branch', branch, '--path', helperTarget, '--base', baseCommit, ...(reuseExisting ? ['--reuse-existing'] : [])], sourceRoot);
    if (result.code) throw Object.assign(Error(result.stderr.trim() || result.stdout.trim()), { exitCode: result.code });
    return;
  }
  const args = [helper, '--branch', branch, '--path', helperTarget, '--base', baseCommit];
  if (reuseExisting) args.push('--reuse-existing');
  const result = await command('bash', args, sourceRoot);
  if (result.code) throw Object.assign(Error(result.stderr.trim() || result.stdout.trim()), { exitCode: result.code });
}

export async function createWorkspace(request, options = {}) {
  const checked = await planWorkspace(request, options);
  const helper = await fs.readFile(path.join(checked.packageRoot, 'assets/skills/my-create-worktree/scripts/create-worktree.sh'), 'utf8');
  if (!helper.includes('--path')) throw Error('当前 worktree helper 缺少 --path 能力，请使用含 workspace Skill 的同版本 mai 包');
  const help = await command('git', ['worktree', '-h']);
  if (!/(?:^|[\s\[])-z(?:[\s,\]])/m.test(help.stdout + help.stderr)) throw Error('Git 需要支持 worktree list --porcelain -z');
  await fs.mkdir(checked.root, { recursive: true });
  return locked(checked.root, async () => {
    const plan = await planWorkspace(request, options);
    const requestContent = await saveRequest(plan);
    let expected = (await stateAt(plan.root)).content;
    const state = plan.existing || { version: 1, root: plan.root, workspaceId: plan.workspaceId, requestHash: plan.requestHash, home: plan.home,
      request: plan.input, repositories: plan.repositories.map(repo => ({ id: repo.id, source: repo.source })),
      members: plan.members.map(member => ({ ...member, status: 'pending' })) };
    state.requestPath = plan.requestPath;
    state.errors = []; state.complete = false;
    const save = async () => {
      await safe(plan.root, REQUEST);
      if (await read(plan.root, REQUEST) !== requestContent) throw conflict('workspace 请求已被其他会话修改，请重新读取');
      if (await read(plan.root, STATE) !== expected) throw conflict('workspace 清单已被其他会话修改，请重新读取');
      const next = json(state);
      await write(plan.root, STATE, next); expected = next;
    };
    await save();
    for (const repo of plan.repositories) {
      const record = state.repositories.find(item => item.id === repo.id);
      try {
        record.cloning = true; await save();
        const info = await materializeRepository(plan, repo, state);
        if (record.common && record.common !== info.common) throw conflict(`仓库 Git 来源已变化：${repo.id}`);
        Object.assign(record, info);
        record.baseCommit ||= repo.base ? await git(info.root, 'rev-parse', '--verify', '--end-of-options', `${repo.base}^{commit}`) : info.head;
        record.config ||= await cli(plan.cliPath, plan.home, 'config', info.root);
        delete record.error; await save();
      } catch (error) { record.error = error.message; state.errors.push(`${repo.id}：${error.message}`); await save(); }
    }
    try {
      state.specs = { ...plan.specs, ...state.specs, kind: plan.specs.kind, path: plan.specs.path, created: false };
      if (plan.specs.kind === 'git') {
        if (plan.specs.sourceChanges && !plan.specs.base) throw conflict('specs 来源有未提交资料，请选择 kind: directory 复用现有目录，或明确 base 使用已提交基线');
        const specsRepo = { id: `${plan.workspaceId}-specs`, source: plan.specs.source };
        state.specs.cloning = true;
        await save();
        let info;
        if (remoteSource(specsRepo.source)) {
          // Keep the specs clone checkpoint separate from member repository records.
          const specsState = { repositories: [...state.repositories, { ...state.specs, id: specsRepo.id }] };
          info = await materializeRepository(plan, specsRepo, specsState);
        } else info = await repositoryInfo(specsRepo.source);
        state.specs.sourceRoot = info.root; state.specs.root = info.root;
        state.specs.baseCommit ||= plan.specs.base ? await git(info.root, 'rev-parse', '--verify', '--end-of-options', `${plan.specs.base}^{commit}`) : info.head;
        await save();
        state.specs.branch = plan.specs.branch || `codex/${plan.workspaceId}-specs`;
        await worktree(plan, info.root, plan.specs.path, state.specs.branch, state.specs.baseCommit, false);
        state.specs.created = true;
        await save();
      } else if (plan.specs.kind === 'new') await fs.mkdir(plan.specs.path, { recursive: true });
      await fs.mkdir(plan.specs.overviewRoot, { recursive: true });
      state.specs = { ...state.specs, path: plan.specs.path, overviewPath: plan.specs.overviewPath };
      state.specs.status = 'ready';
      delete state.specs.error;
    } catch (error) {
      state.specs ||= {}; state.specs.status = 'failed'; state.specs.error = error.message;
      state.errors.push(`specs：${error.message}`);
    }
    await save();
    for (const member of state.members) {
      member.worktreeCreated = false;
      const repo = state.repositories.find(item => item.id === member.repository);
      try {
        if (repo.error) throw Error(`来源仓库准备失败：${repo.error}`);
        member.config ||= await validateConfig(settings(plan.input, member, repo.config), plan.home);
        if (!member.baseCommit) {
          const source = plan.input.repositories.find(item => item.id === member.repository);
          const branch = await command('git', ['-C', repo.root, 'rev-parse', '--verify', `refs/heads/${member.branch}^{commit}`]);
          member.baseCommit = member.reuseExisting && !source.base && !branch.code ? branch.stdout.trim() : repo.baseCommit;
        }
        await save();
        await worktree(plan, repo.root, member.path, member.branch, member.baseCommit, member.reuseExisting);
        member.worktreeCreated = true;
        member.status = 'worktree-created'; await save();
        let healthy = false;
        if (member.initialization?.applied) {
          const current = await cli(plan.cliPath, plan.home, 'config', member.path);
          member.config = await validateConfig({ version: 1, tools: current.tools, skills: current.skills }, plan.home);
          const checked = await command(process.execPath, [plan.cliPath, 'doctor', '--project', member.path, '--home', plan.home]);
          if (!checked.code) healthy = JSON.parse(checked.stdout).healthy;
        }
        if (!healthy) {
          const preview = await cli(plan.cliPath, plan.home, 'plan', member.path, configArgs(member.config).filter(arg => arg !== '--yes'));
          if (!options.allowRemovals && preview.actions.some(action => action.action === 'remove')) throw conflict('mai 初始化计划含移除动作，需要明确授权后使用 --allow-removals');
          member.initialization = await cli(plan.cliPath, plan.home, 'init', member.path, [...configArgs(member.config), ...(!options.allowRemovals ? ['--no-removals'] : [])]);
        }
        if (!healthy && !member.initialization.complete) throw Error(`mai 初始化部分完成，恢复目录为 ${member.initialization.recovery || '未生成'}`);
        member.status = 'initialized'; await save();
        await memberContext(plan, state, member);
        member.doctor = await cli(plan.cliPath, plan.home, 'doctor', member.path);
        if (!member.doctor.healthy) throw Error('mai doctor 检查存在待同步项');
        delete member.error;
      } catch (error) { member.status = 'failed'; member.error = error.message; state.errors.push(`${member.id}：${error.message}`); }
      await save();
    }
    state.complete = state.members.every(member => member.status === 'ready') && !state.errors.length;
    const worktrees = state.members.map(member => ({
      id: member.id, role: member.role, repository: member.repository,
      source: state.repositories.find(repo => repo.id === member.repository).source,
      path: member.path, branch: member.branch, baseCommit: member.baseCommit,
      status: member.status, created: member.worktreeCreated,
    }));
    if (plan.specs.kind === 'git') worktrees.push({
      id: `${plan.workspaceId}-specs`, role: '共享规格', source: plan.specs.source,
      path: plan.specs.path, branch: state.specs.branch || plan.specs.branch || `codex/${plan.workspaceId}-specs`,
      baseCommit: state.specs.baseCommit, status: state.specs.status, created: state.specs.created,
    });
    const result = { complete: state.complete, root: plan.root, requestPath: plan.requestPath, statePath: plan.statePath,
      overviewPath: plan.specs.overviewPath, specs: state.specs, worktrees, members: state.members, errors: state.errors };
    try {
      if (state.specs.error) throw Error(state.specs.error);
      state.overviewHash = await managed(plan.specs.overviewRoot, 'WORKSPACE.md', 'overview', overviewBody(plan, state, result), state.overviewHash);
      state.overview = plan.specs.overviewPath;
      delete state.overviewError;
    } catch (error) { state.complete = false; state.overviewError = error.message; state.errors.push(`总览：${error.message}`); }
    await save();
    return { ...result, complete: state.complete, overviewWritten: Boolean(state.overview && !state.overviewError) };
  });
}
