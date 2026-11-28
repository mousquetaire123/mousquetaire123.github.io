'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');

const root = fs.realpathSync(path.resolve(__dirname, '..'));
const sourceBranchFallback = 'codex/blog-source';
const args = new Set(process.argv.slice(2));

function run(command, parameters, options = {}) {
  const result = spawnSync(command, parameters, {
    cwd: root,
    stdio: options.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    ...options
  });
  if (result.error) throw new Error(`无法运行 ${command}：${result.error.message}`);
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(`${command} ${parameters.join(' ')} 失败（退出码 ${result.status}）。\n${result.stderr || ''}`);
  }
  return result;
}

function git(...parameters) {
  return run('git', parameters, { capture: true }).stdout.trim();
}

function findNpmCli() {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
    ...(process.env.PATH || '').split(path.delimiter).map(dir =>
      path.join(dir.replace(/^"|"$/g, ''), 'node_modules/npm/bin/npm-cli.js'))
  ];
  const cli = candidates.find(file => file && file.endsWith('.js') && fs.existsSync(file));
  if (!cli) throw new Error('找不到 npm。请安装包含 npm 的 Node.js，或通过 npm run deploy 启动。');
  return cli;
}

function configuration() {
  const projectRequire = createRequire(path.join(root, 'package.json'));
  let hexoPackage;
  try {
    hexoPackage = projectRequire.resolve('hexo/package.json');
  } catch {
    throw new Error('尚未安装依赖。请运行 npm ci，或直接双击 deploy.cmd 自动安装。');
  }
  const yaml = createRequire(hexoPackage)('js-yaml');
  const config = yaml.load(fs.readFileSync(path.join(root, '_config.yml'), 'utf8'));
  const deployment = config && config.deploy;
  const repository = deployment && (deployment.repo || deployment.repository);
  if (!deployment || deployment.type !== 'git' || typeof repository !== 'string' ||
      !repository.trim() || repository.includes(',') || !deployment.branch) {
    throw new Error('_config.yml 必须配置一个 git 部署目标，以及明确的 repository 和 branch。');
  }
  const branch = String(deployment.branch);
  git('check-ref-format', '--branch', branch);

  // hexo clean recursively removes this directory. Resolve and constrain it first.
  const publicDir = path.resolve(root, config.public_dir || 'public');
  const expectedPublicDir = path.join(root, 'public');
  if (publicDir !== expectedPublicDir ||
      (fs.existsSync(publicDir) && fs.realpathSync(publicDir) !== expectedPublicDir)) {
    throw new Error('为避免清理错误目录，脚本只支持项目内未重定向的 public/ 输出目录。');
  }
  const sourceDir = path.resolve(root, config.source_dir || 'source');
  const sourceRelative = path.relative(publicDir, sourceDir);
  if (!sourceRelative || (!sourceRelative.startsWith(`..${path.sep}`) &&
      sourceRelative !== '..' && !path.isAbsolute(sourceRelative))) {
    throw new Error('文章目录不能位于待清理的 public/ 内。');
  }
  return {
    repository: repository.trim(), branch, publicDir,
    hexo: path.join(path.dirname(hexoPackage), 'bin', 'hexo'),
    url: config.url || ''
  };
}

function sourceIdentity(kind) {
  const value = git('var', `GIT_${kind}_IDENT`);
  const match = /^(.*) <([^>]+)> \d+ [+-]\d+$/.exec(value);
  if (!match) throw new Error('请先配置 Git 的 user.name 和 user.email。');
  return { name: match[1], email: match[2] };
}

function main() {
  for (const arg of args) {
    if (!['--check', '--build-only', '--skip-install', '--help'].includes(arg)) {
      throw new Error(`未知参数：${arg}。使用 --help 查看用法。`);
    }
  }
  if (args.has('--help')) {
    console.log('用法：node tools/deploy.cjs [--check | --build-only] [--skip-install]');
    console.log('默认：npm ci → 清理构建 → 提交并备份源码 → 发布网站');
    console.log('--check        仅检查本地环境和配置，不安装、不构建、不提交、不联网');
    console.log('--build-only   仅构建，不提交、不推送；--skip-install 跳过 npm ci');
    return;
  }
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 20 || (major === 20 && minor < 19)) {
    throw new Error('Hexo 需要 Node.js >=20.19.0。');
  }
  run('git', ['--version']);
  if (fs.realpathSync(git('rev-parse', '--show-toplevel')) !== root) {
    throw new Error('脚本必须位于博客源码仓库的根目录。');
  }
  const currentBranch = git('symbolic-ref', '--quiet', '--short', 'HEAD');
  if (git('ls-files', '--unmerged')) throw new Error('请先解决 Git 合并冲突，再部署。');
  for (const state of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply']) {
    if (fs.existsSync(path.resolve(root, git('rev-parse', '--git-path', state)))) {
      throw new Error('Git 正在合并、变基或挑选提交，请完成后再部署。');
    }
  }

  const checkOnly = args.has('--check');
  const buildOnly = args.has('--build-only');
  const approvedWorkspace = process.env.ETHER_STUDIO_APPROVED_WORKSPACE;
  function verifyApprovalScope() {
    if (!approvedWorkspace || checkOnly || buildOnly) return;
    const { buildManager } = require('./studio/build.cjs');
    if (buildManager(root).workspace().fingerprint !== approvedWorkspace) {
      throw new Error('工作区与 Studio 审批内容不一致，请重新构建并申请部署。');
    }
  }
  const lockDir = path.join(root, '.deploy-lock');
  if (!checkOnly) {
    try {
      fs.mkdirSync(lockDir);
    } catch (error) {
      if (error.code === 'EEXIST') {
        throw new Error('已有部署正在运行。如上次异常退出，请确认没有部署进程后删除 .deploy-lock 文件夹。');
      }
      throw error;
    }
  }
  try {
    verifyApprovalScope();
    if (!checkOnly && !args.has('--skip-install')) {
      console.log('\n[1/4] 按 package-lock.json 安装依赖…');
      run(process.execPath, [findNpmCli(), 'ci', '--no-audit', '--no-fund']);
    }
    const config = configuration();
    const sourceBranch = currentBranch === config.branch ? sourceBranchFallback : currentBranch;
    if (sourceBranch === config.branch) throw new Error('源码分支与发布分支不能相同。');
    if (currentBranch === config.branch &&
        run('git', ['show-ref', '--verify', '--quiet', `refs/heads/${sourceBranch}`],
          { capture: true, allowFailure: true }).status === 0) {
      throw new Error(`源码分支 ${sourceBranch} 已存在，请先 git switch ${sourceBranch} 再运行。`);
    }
    const author = sourceIdentity('AUTHOR');
    const committer = sourceIdentity('COMMITTER');
    console.log(`\n源码备份分支：${sourceBranch}`);
    console.log(`静态发布分支：${config.branch}`);
    console.log(`发布仓库：${config.repository}`);
    if (checkOnly) {
      console.log('\n本地检查通过。实际部署会先备份所有未忽略的源码修改，再发布网站。');
      return;
    }

    console.log('\n[2/4] 清理并重新构建网站…');
    run(process.execPath, [config.hexo, 'clean']);
    run(process.execPath, [config.hexo, 'generate', '--bail']);
    if (!fs.existsSync(path.join(config.publicDir, 'index.html'))) {
      throw new Error('未生成 public/index.html，停止部署。');
    }
    fs.writeFileSync(path.join(config.publicDir, '.nojekyll'), '');
    if (buildOnly) {
      console.log(`\n构建成功，输出目录：${config.publicDir}。未提交或推送。`);
      return;
    }

    verifyApprovalScope();
    console.log('\n[3/4] 提交并备份源码…');
    if (currentBranch === config.branch) run('git', ['switch', '-c', sourceBranch]);
    run('git', ['add', '--all']);
    const changes = run('git', ['diff', '--cached', '--quiet'], { capture: true, allowFailure: true });
    if (changes.status === 1) {
      run('git', ['commit', '-m', `Update blog: ${new Date().toISOString()}`]);
    } else if (changes.status !== 0) {
      throw new Error('无法检查暂存区，停止部署。');
    } else {
      console.log('源码没有新修改，继续备份当前提交。');
    }
    // A normal push must succeed before the deployer may replace the static branch.
    run('git', ['push', '--set-upstream', config.repository, `HEAD:refs/heads/${sourceBranch}`]);

    console.log('\n[4/4] 发布静态网站…');
    run(process.execPath, [config.hexo, 'deploy', '--repo', config.repository,
      '--branch', config.branch, '--no-ignore_hidden'], {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email,
        GIT_COMMITTER_NAME: committer.name, GIT_COMMITTER_EMAIL: committer.email
      }
    });
    console.log(`\n部署推送成功：${config.url}`);
    console.log('GitHub Pages 还需要一些时间更新，请稍后刷新网站。');
  } finally {
    if (!checkOnly) fs.rmdirSync(lockDir);
  }
}

try {
  main();
} catch (error) {
  console.error(`\n[失败] ${error.message}`);
  process.exitCode = 1;
}
