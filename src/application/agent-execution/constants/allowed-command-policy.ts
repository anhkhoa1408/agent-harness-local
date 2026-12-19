export class AllowedCommandPolicy {
  private constructor() {}
  // Interpreters and shells run arbitrary code, so a check using one never earns a grant.
  static readonly INTERPRETERS: readonly string[] = [
    "sh",
    "bash",
    "zsh",
    "fish",
    "dash",
    "env",
    "sudo",
    "su",
    "xargs",
    "eval",
    "exec",
    "node",
    "nodejs",
    "python",
    "python2",
    "python3",
    "perl",
    "ruby",
    "php",
    "deno",
    "bun",
    "osascript",
    "powershell",
    "pwsh",
    "cmd",
  ];
  // Launchers whose grant must name the subcommand (and script) to stay narrow.
  static readonly LAUNCHERS: readonly string[] = [
    "npm",
    "pnpm",
    "yarn",
    "npx",
    "pnpx",
    "bunx",
    "cargo",
    "go",
    "mvn",
    "gradle",
    "make",
    "dotnet",
  ];
  static readonly SCRIPT_RUNNERS: readonly string[] = ["run", "run-script"];
  static readonly MAX_PREFIX_TOKENS = 3;
  static readonly PLAIN_TOOL_NAME = /^[A-Za-z0-9._-]+$/;
  static readonly INVALID_ENTRY = /[(),*\n\r]/;
  static readonly STOP_ARGUMENT = /^-|[/\\=\s]/;
}
