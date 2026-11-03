import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { collieExtension, systemPrompt } from "../src/extension.js";

test("pi loads only Collie's tools and omits project instructions", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "collie-pi-"));
  try {
    await writeFile(join(cwd, "AGENTS.md"), "SECRET_PROJECT_INSTRUCTIONS");
    const settingsManager = SettingsManager.inMemory();
    const loader = new DefaultResourceLoader({
      cwd, agentDir: cwd, settingsManager, noExtensions: true, noSkills: true,
      noPromptTemplates: true, noContextFiles: true, systemPrompt,
      extensionFactories: [collieExtension(cwd)],
    });
    await loader.reload();
    const { session } = await createAgentSession({
      cwd, agentDir: cwd, settingsManager, resourceLoader: loader,
      sessionManager: SessionManager.inMemory(cwd),
      tools: ["create_codex_session", "send_to_codex_session", "wait"],
    });
    try {
      assert.deepEqual(session.getActiveToolNames().sort(), ["create_codex_session", "send_to_codex_session", "wait"]);
      assert.ok(!session.systemPrompt.includes("SECRET_PROJECT_INSTRUCTIONS"));
    } finally { session.dispose(); }
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
