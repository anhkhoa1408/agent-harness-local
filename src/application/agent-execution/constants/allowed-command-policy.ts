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
  // Launcher subcommands that run arbitrary code, checked with INTERPRETERS on the 2nd and 3rd tokens.
  static readonly LAUNCHED_INTERPRETERS: readonly string[] = [
    "tsx",
    "ts-node",
    "zx",
    "exec",
    "dlx",
    "x",
    "eval",
    "bash",
    "sh",
  ];
  // Plain executables that may be granted; any other plain tool (git, rm, curl, ...) gets no grant.
  static readonly TEST_TOOLS: readonly string[] = [
    "pytest",
    "vitest",
    "jest",
    "mocha",
    "ava",
    "tsc",
    "eslint",
    "prettier",
    "phpunit",
    "rspec",
    "rake",
    "mypy",
    "ruff",
    "flake8",
    "pylint",
    "black",
    "rubocop",
  ];
  // Package managers and the subcommands that install an approved plan dependency.
  static readonly DEPENDENCY_INSTALLERS: Readonly<
    Record<string, readonly string[]>
  > = {
    npm: ["install", "i", "add"],
    pnpm: ["install", "i", "add"],
    yarn: ["install", "add"],
    pip: ["install"],
    pip3: ["install"],
    cargo: ["add"],
    bundle: ["add"],
    composer: ["require"],
  };
  static readonly DEPENDENCY_FLAGS: readonly string[] = [
    "-D",
    "--save-dev",
    "-E",
    "--save-exact",
    "--dev",
  ];
  static readonly DEPENDENCY_TOKEN = /^[A-Za-z0-9@._/:=~^+-]+$/;
  static readonly SCRIPT_RUNNERS: readonly string[] = ["run", "run-script"];
  static readonly MAX_PREFIX_TOKENS = 3;
  static readonly INVALID_ENTRY = /[(),*\n\r]/;
  static readonly STOP_ARGUMENT = /^-|[/\\=\s]/;
}
