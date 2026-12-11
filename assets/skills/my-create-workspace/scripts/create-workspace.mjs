#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(import.meta.url);
async function packageAt(directory) {
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
    if (pkg.name !== '@easyuseai/my-ai-infra') return null;
    await fs.access(path.join(directory, 'src/workspace.mjs'));
    return directory;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
async function resolvePackage(options) {
  if (options.mai) {
    const cli = await fs.realpath(path.resolve(options.mai));
    const root = await packageAt(path.dirname(path.dirname(cli)));
    if (!root) throw Error('--mai 需要指向包含 workspace 能力的 my-ai-infra 包 bin/my-ai-infra.mjs');
    return { root, cli };
  }
  const sourceRoot = await packageAt(path.resolve(path.dirname(script), '../../../..'));
  if (sourceRoot) return { root: sourceRoot, cli: path.join(sourceRoot, 'bin/my-ai-infra.mjs') };
  for (const directory of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const name of ['mai', 'my-ai-infra']) {
      try {
        const cli = await fs.realpath(path.join(directory, name));
        const root = await packageAt(path.dirname(path.dirname(cli)));
        if (root) return { root, cli };
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const root = await packageAt(path.join(directory, 'node_modules/@easyuseai/my-ai-infra'));
    if (root) return { root, cli: path.join(root, 'bin/my-ai-infra.mjs') };
  }
  const home = path.resolve(options.home || process.env.MY_AI_INFRA_HOME || path.join(os.homedir(), '.my-ai-infra'));
  const runtime = await packageAt(path.join(home, 'runtime'));
  if (runtime) return { root: runtime, cli: path.join(runtime, 'bin/my-ai-infra.mjs') };
  throw Error('未找到支持 workspace 的 mai 包，请使用同版本 mai，或通过 --mai 指定包内 bin/my-ai-infra.mjs');
}

try {
  const options = {};
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index++) {
    const name = args[index];
    if (['--prepare', '--check', '--allow-removals', '--help'].includes(name)) {
      options[name.slice(2)] = true; continue;
    }
    if (!['--file', '--home', '--mai'].includes(name) || options[name.slice(2)] !== undefined || !args[index + 1] || args[index + 1].startsWith('--')) throw Error(`无效或重复参数：${name}`);
    options[name.slice(2)] = args[++index];
  }
  if (options.help) {
    console.log('node create-workspace.mjs --file INPUT.json|- [--prepare | --check] [--home PATH] [--mai PATH] [--allow-removals]\n--prepare 校验输入并生成 <workspace>/workspace.request.json；--file - 从标准输入读取 JSON。\n--check 只读预检；默认创建工作区，保存固定请求并将执行结果写入 .mai-workspace.json 和 specs 总览。');
  } else {
    if (!options.file) throw Error('需要 --file workspace 请求 JSON');
    if (options.prepare && options.check) throw Error('--prepare 与 --check 互斥');
    let content;
    if (options.file === '-') {
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      content = Buffer.concat(chunks).toString('utf8');
    } else content = await fs.readFile(path.resolve(options.file), 'utf8');
    const request = JSON.parse(content);
    const resolved = await resolvePackage(options);
    const { prepareWorkspaceRequest, planWorkspace, createWorkspace, formatWorkspaceSummary } = await import(pathToFileURL(path.join(resolved.root, 'src/workspace.mjs')));
    const settings = { packageRoot: resolved.root, cliPath: resolved.cli, ...(options.home ? { home: options.home } : {}), allowRemovals: Boolean(options['allow-removals']) };
    let result;
    if (options.prepare) result = await prepareWorkspaceRequest(request, settings);
    else if (options.check) result = await planWorkspace(request, settings);
    else result = await createWorkspace(request, settings);
    console.log(JSON.stringify(result, null, 2));
    if (options.prepare) console.error(`请求准备完成，文件为 ${result.requestPath}。后续预检、创建和重试使用该文件。`);
    else if (!options.check) {
      console.error(formatWorkspaceSummary(result));
      if (!result.overviewWritten) console.error('\n规格总览待同步，请检查执行登记和错误后重试。');
      if (result.errors.length) console.error('\n待处理问题\n' + result.errors.map(error => `- ${error}`).join('\n'));
    }
    if (!options.prepare && !options.check && !result.complete) process.exitCode = 2;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = error.exitCode || 1;
}
