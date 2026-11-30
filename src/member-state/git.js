// What git knows about this project: where the repo is, who you are, which files you have changed,
// and which files sit in commits that no remote has yet.
//
// Everything here runs plain git commands (https://git-scm.com/docs). Any git failure (not a repo,
// git not installed, no commits yet) gives an empty answer instead of an error, because coco should
// keep working outside git, just without file blocking.

import { execFileSync } from 'node:child_process';

// Runs one git command inside `dir` and returns its raw output, or '' if git fails.
function git(dir, args) {
  try {
    return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

// Splits NUL-separated output (from -z) into its non-empty parts.
function splitNul(output) {
  return output.split('\0').filter((part) => part !== '');
}

// Paths from `git diff --numstat -z --no-renames`: each entry is "added<TAB>deleted<TAB>path".
function numstatPaths(output) {
  const entries = splitNul(output);
  return entries.map((entry) => entry.split('\t').slice(2).join('\t'));
}

// The repo's top folder, or null when `dir` is not inside a git repo.
export function repoRoot(dir) {
  const root = git(dir, ['rev-parse', '--show-toplevel']).trim();
  return root === '' ? null : root;
}

// The name from `git config user.name`, or '' if none is set.
export function userName(dir) {
  return git(dir, ['config', 'user.name']).trim();
}

// The short hash of the current commit, or '' before the first commit.
export function headCommit(dir) {
  return git(dir, ['rev-parse', '--short', 'HEAD']).trim();
}

// The id git gives this file's current content (`git hash-object`), or '' if it doesn't exist.
// Notes keep these so a reader can tell when a file has changed since the note was written.
export function fileHash(root, file) {
  return git(root, ['hash-object', '--', file]).trim();
}

// Files with uncommitted changes, relative to the repo root, including new untracked files.
// --ignore-cr-at-eol leaves out files whose only change is line endings (common on Windows).
function uncommittedFiles(root) {
  const hasCommits = git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).trim() !== '';
  const untracked = splitNul(git(root, ['ls-files', '--others', '--exclude-standard', '-z']));

  if (!hasCommits) {
    const staged = splitNul(git(root, ['ls-files', '-z']));
    return [...staged, ...untracked];
  }
  const changed = numstatPaths(git(root, ['diff', '--numstat', '-z', '--no-renames', '--ignore-cr-at-eol', 'HEAD']));
  return [...changed, ...untracked];
}

// Files changed in local commits that no remote has yet. With no remote at all, there is
// nothing to push to, so nothing counts as unpushed.
function unpushedFiles(root) {
  const remotes = git(root, ['remote']).trim();
  if (remotes === '') {
    return [];
  }

  // Unpushed commits, newest first. The base is the parent of the oldest one.
  const commits = git(root, ['rev-list', 'HEAD', '--not', '--remotes']).trim().split('\n').filter(Boolean);
  if (commits.length === 0) {
    return [];
  }
  const oldest = commits[commits.length - 1];
  const parent = git(root, ['rev-parse', '--verify', '--quiet', `${oldest}^`]).trim();
  // A branch that never touched a remote starts from the empty tree (git's well-known empty tree id).
  const base = parent === '' ? '4b825dc642cb6eb9a060e54bf8d69288fbee4904' : parent;

  return numstatPaths(git(root, ['diff', '--numstat', '-z', '--no-renames', '--ignore-cr-at-eol', base, 'HEAD']));
}

// Both lists at once. A file in both counts as uncommitted only.
export function changedFiles(root) {
  const files = uncommittedFiles(root).sort();
  const uncommitted = new Set(files);
  const unpushed = unpushedFiles(root).filter((file) => !uncommitted.has(file)).sort();
  return { files, unpushed };
}
