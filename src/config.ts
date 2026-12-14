import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

export const configDir = join(homedir(), '.config', 'gemini-research');
export const runtimeDir = join(configDir, 'runtime');
export const configPath = join(configDir, 'config.json');
export const tokenPath = join(configDir, 'extension-token');
export const tokenAction = 'Install Microsoft Playwright Extension (https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm). Copy PLAYWRIGHT_MCP_EXTENSION_TOKEN from its popup and save only the token in ~/.config/gemini-research/extension-token.';

export class SetupError extends Error {}

const chromeExecutable = process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  : 'google-chrome';

const configSchema = z.object({
  profile_dir_name: z.string().min(1).default('Default'),
  chrome_executable: z.string().min(1).default(chromeExecutable),
  connect_timeout: z.number().positive().default(30),
  page_timeout: z.number().positive().default(30),
  stall_seconds: z.number().positive().default(120),
  wait_interval: z.number().positive().default(15),
  wait_timeout: z.number().positive().default(1800),
  wait_error_tolerance_seconds: z.number().positive().default(1800),
  done_confirm_seconds: z.number().positive().default(90),
  tab_group_name: z.string().min(1).default('gemini-research'),
  idle_seconds: z.number().positive().default(600),
}).strict();

export type Config = z.output<typeof configSchema>;

export async function readOptional(path: string) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return undefined;
    throw error;
  }
}

export async function readConfig(path = configPath) {
  try {
    const contents = await readOptional(path);
    const config = configSchema.parse(contents === undefined ? {} : JSON.parse(contents));
    return { config, using_defaults: contents === undefined };
  } catch (error) {
    const reason = error instanceof z.ZodError
      ? error.issues.map(issue => `${issue.path.join('.') || 'config'}: ${issue.message}`).join(', ')
      : errorMessage(error);
    throw new SetupError(`Invalid configuration (${path}): ${reason}. Run gemini-research doctor for guided setup.`);
  }
}

export async function loadConfig(): Promise<Config> {
  return (await readConfig()).config;
}

export async function loadToken(): Promise<string> {
  let token;
  try {
    token = (await readOptional(tokenPath))?.trim();
  } catch (error) {
    throw new SetupError(`Cannot read ${tokenPath}: ${errorMessage(error)}. Run gemini-research doctor for guided setup.`);
  }
  if (!token)
    throw new SetupError(`Missing or empty Playwright extension token file: ${tokenPath}. ${tokenAction} Run gemini-research doctor for guided setup.`);
  return token;
}

export async function prepareRuntime() {
  await mkdir(runtimeDir, { mode: 0o700, recursive: true });
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
