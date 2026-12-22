export type Env = { [name: string]: string | undefined }
export type Config = { protectedPaths: string[]; protectedDirs: string[]; secretTools: string[]; wrappers: string[]; broken: string[] }
export type Outside = { home: string; configDir?: string; exists: (path: string) => Promise<boolean>; isDir: (path: string) => Promise<boolean> }

export function loadConfig(from: { env: Env; home: string; read: (path: string) => Promise<string | undefined> }): Promise<Config>
export function evaluate(input: { tool_name: string; tool_input: unknown; cwd: string }, cfg: Config, env: Env, sys: Outside): Promise<string>
