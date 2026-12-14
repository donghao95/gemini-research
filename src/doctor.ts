import { access, constants, stat } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { run } from './client.ts';
import { configDir, errorMessage, readConfig, readOptional, tokenAction } from './config.ts';
import { signInAction } from './connect.ts';

export type CheckStatus = {
  ok: boolean | null;
  skipped?: boolean;
  details?: Record<string, unknown>;
  error?: string;
};

export type DoctorIssue = {
  step: 'node' | 'config' | 'chrome_executable' | 'extension_token' | 'extension_connection' | 'gemini_session';
  summary: string;
  user_action: string;
};

const skipped: CheckStatus = { ok: null, skipped: true };

export function supportedNode(version: string) {
  const match = /^(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?:\+[\w.-]+)?$/.exec(version);
  if (!match)
    return false;
  const [, major, minor, patch, prerelease] = match;
  if (+major !== 20)
    return +major > 20;
  if (+minor !== 19)
    return +minor > 19;
  return +patch > 0 || !prerelease;
}

export async function findExecutable(name: string, path = process.env.PATH) {
  const candidates = /^[.]|[\\/]/.test(name) ? [name] : (path?.split(delimiter) ?? []).map(dir => join(dir, name));
  for (const candidate of candidates) {
    try {
      if (!(await stat(candidate)).isFile())
        continue;
      if (process.platform !== 'win32')
        await access(candidate, constants.X_OK);
      return candidate;
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes((error as NodeJS.ErrnoException).code!))
        throw error;
    }
  }
}

export async function runDoctor(directory = configDir, checkSession = () => run('doctor', {})) {
  const issues: DoctorIssue[] = [];
  const version = process.versions.node;
  const checks: Record<DoctorIssue['step'], CheckStatus> = {
    node: { ok: supportedNode(version), details: { version } },
    config: skipped, chrome_executable: skipped, extension_token: skipped,
    extension_connection: skipped, gemini_session: skipped,
  };
  if (!checks.node.ok)
    issues.push({
      step: 'node', summary: `Node.js ${version} is unsupported.`,
      user_action: 'Upgrade to Node.js >= 20.19.0. Use Node.js 24 for source tests.',
    });

  const path = join(directory, 'config.json');
  let executable: string | undefined;
  try {
    const { config, using_defaults } = await readConfig(path);
    checks.config = { ok: true, details: { path, using_defaults } };
    executable = config.chrome_executable;
  } catch (error) {
    checks.config = { ok: false, details: { path }, error: errorMessage(error) };
    issues.push({ step: 'config', summary: 'Invalid or unreadable configuration.', user_action: `Fix ${path} using the error in checks.config.error.` });
  }
  if (executable) {
    try {
      const found = await findExecutable(executable);
      checks.chrome_executable = { ok: !!found, details: { path: found ?? executable } };
    } catch (error) {
      checks.chrome_executable = { ok: false, details: { path: executable }, error: errorMessage(error) };
    }
    if (!checks.chrome_executable.ok)
      issues.push({
        step: 'chrome_executable', summary: `Cannot run Chrome at ${executable}.`,
        user_action: `Install Chrome or set chrome_executable in ${path} to the Chrome executable path.`,
      });
  }

  const tokenPath = join(directory, 'extension-token');
  try {
    const present = !!(await readOptional(tokenPath))?.trim();
    checks.extension_token = { ok: present, details: { path: tokenPath, present } };
  } catch (error) {
    checks.extension_token = { ok: false, details: { path: tokenPath, present: false }, error: errorMessage(error) };
  }
  if (!checks.extension_token.ok)
    issues.push({ step: 'extension_token', summary: 'Extension token is missing, empty or unreadable.', user_action: tokenAction });

  if (checks.config.ok && checks.chrome_executable.ok && checks.extension_token.ok) {
    try {
      checks.gemini_session = await checkSession();
      checks.extension_connection = { ok: true };
    } catch {
      // 扩展连接错误可能包含带令牌的握手地址，不直接转发。
      checks.extension_connection = { ok: false };
      issues.push({
        step: 'extension_connection', summary: 'Could not connect to the Playwright Extension.',
        user_action: 'Start Chrome, check that the Playwright Extension is installed in the correct profile and the saved token matches its popup. Allow the connection if prompted.',
      });
    }
    if (checks.gemini_session.ok === false) {
      const loggedOut = checks.gemini_session.details?.signed_in === false;
      issues.push({
        step: 'gemini_session', summary: loggedOut ? 'Gemini is signed out.' : 'Could not verify the Gemini interface.',
        user_action: loggedOut ? signInAction : 'Open https://gemini.google.com/app in Chrome and check that the editor and mode picker load.',
      });
    }
  }
  return { ok: issues.length === 0, checks, issues, next_step: issues[0]?.user_action ?? null };
}
