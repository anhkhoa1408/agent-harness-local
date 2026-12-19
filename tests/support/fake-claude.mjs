#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";

const mode = process.env.FAKE_CLAUDE_MODE ?? "ok";
const argv = process.argv.slice(2);

if (process.env.FAKE_CLAUDE_ARGS_PATH) {
  writeFileSync(process.env.FAKE_CLAUDE_ARGS_PATH, JSON.stringify(argv));
}

if (process.env.FAKE_CLAUDE_ENV_PATH) {
  writeFileSync(
    process.env.FAKE_CLAUDE_ENV_PATH,
    JSON.stringify(Object.keys(process.env)),
  );
}

if (process.env.FAKE_CLAUDE_PID_PATH) {
  writeFileSync(process.env.FAKE_CLAUDE_PID_PATH, String(process.pid));
}

if (process.env.FAKE_CLAUDE_STDIN_PATH && argv[0] !== "auth") {
  writeFileSync(process.env.FAKE_CLAUDE_STDIN_PATH, readFileSync(0, "utf8"));
}

if (process.env.FAKE_CLAUDE_INSTRUCTIONS_PATH && argv[0] !== "auth") {
  const flagIndex = argv.indexOf("--append-system-prompt-file");

  writeFileSync(
    process.env.FAKE_CLAUDE_INSTRUCTIONS_PATH,
    JSON.stringify({
      path: argv[flagIndex + 1],
      text: readFileSync(argv[flagIndex + 1], "utf8"),
    }),
  );
}

const allowedToolsIndex = argv.indexOf("--allowedTools");

if (
  allowedToolsIndex !== -1 &&
  (allowedToolsIndex === argv.length - 1 ||
    argv[allowedToolsIndex + 1].startsWith("--"))
) {
  process.stderr.write(
    "error: option '--allowedTools, --allowed-tools <tools...>' argument missing\n",
  );
  process.exit(1);
}

const print = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const sessionId = "session-1";
const usage = { input_tokens: 8, output_tokens: 163 };
const init = {
  type: "system",
  subtype: "init",
  session_id: sessionId,
  model: "claude-opus-5-5",
};
const text = (value) => ({
  type: "assistant",
  message: { role: "assistant", content: [{ type: "text", text: value }] },
  session_id: sessionId,
});
const result = (fields) => ({
  type: "result",
  subtype: "success",
  is_error: false,
  usage,
  permission_denials: [],
  api_error_status: null,
  session_id: sessionId,
  ...fields,
});

if (argv[0] === "auth" && argv[1] === "status" && mode === "auth_hang") {
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}

if (argv[0] === "auth" && argv[1] === "status") {
  const loggedIn = mode !== "logged_out";
  print({ loggedIn, authMethod: loggedIn ? "claude.ai" : "none" });
  process.exit(loggedIn ? 0 : 1);
}

print(init);

if (mode === "hang") {
  setInterval(() => {}, 1000);
} else if (mode === "logged_out") {
  print({
    type: "assistant",
    error: "authentication_failed",
    is_api_error_message: true,
    message: {
      role: "assistant",
      content: [{ type: "text", text: "Not logged in · Please run /login" }],
    },
    session_id: sessionId,
  });
  print(
    result({
      is_error: true,
      result: "Not logged in · Please run /login",
      terminal_reason: "api_error",
    }),
  );
  process.exit(1);
} else if (mode === "bad_model") {
  print(
    result({
      is_error: true,
      api_error_status: 404,
      result:
        "There's an issue with the selected model (opus). It may not exist or you may not have access to it.",
    }),
  );
  process.exit(1);
} else if (mode === "bad_output") {
  print(text("done"));
  print(result({ result: "done" }));
} else {
  print(text("working"));
  print({
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        { type: "tool_use", id: "t1", name: "Read", input: { file_path: "a" } },
      ],
    },
    session_id: sessionId,
  });
  print({
    type: "assistant",
    message: {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "t2",
          name: "StructuredOutput",
          input: { summary: "done" },
        },
      ],
    },
    session_id: sessionId,
  });
  print({
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "t2",
          content: "Structured output provided successfully",
        },
      ],
    },
    session_id: sessionId,
  });
  print(
    result({
      result: '{"summary":"done"}',
      structured_output: { summary: "done" },
      permission_denials:
        mode === "denied"
          ? [
              {
                tool_name: "Bash",
                tool_use_id: "t3",
                tool_input: { command: "rm -rf x" },
              },
            ]
          : [],
    }),
  );
}
