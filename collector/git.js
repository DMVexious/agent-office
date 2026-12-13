// Project condition from git: branch, uncommitted files, unpushed commits, last commit, TODO/FIXME count.
// Read-only git commands only.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';

const git = (dir, args) => new Promise((resolve) => {
  execFile('git', ['-C', dir, ...args], { timeout: 15_000, maxBuffer: 8e6, windowsHide: true }, (err, stdout) =>
    resolve(err && err.code !== 1 ? null : String(stdout || '')));
});

export async function snapshot(dir) {
  if (!existsSync(dir)) return null;
  const inside = await git(dir, ['rev-parse', '--is-inside-work-tree']);
  if (!inside || inside.trim() !== 'true') return { path: dir, branch: null, dirty: 0, ahead: 0, todos: 0 };
  const [branch, status, ahead, last, todos] = await Promise.all([
    git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(dir, ['status', '--porcelain']),
    git(dir, ['rev-list', '--count', '@{u}..HEAD']),
    git(dir, ['log', '-1', '--format=%ct%x09%s']),
    git(dir, ['grep', '-I', '-c', '-E', 'TODO|FIXME']),
  ]);
  const [ct, ...msg] = (last || '').trim().split('\t');
  return {
    path: dir,
    branch: branch ? branch.trim() : null,
    dirty: status ? status.split('\n').filter(Boolean).length : 0,
    ahead: Number((ahead || '0').trim()) || 0,
    last_commit_at: ct ? Number(ct) * 1000 : null,
    last_commit_msg: msg.join('\t').slice(0, 120) || null,
    todos: (todos || '').split('\n').filter(Boolean).reduce((n, l) => n + (Number(l.split(':').pop()) || 0), 0),
  };
}
