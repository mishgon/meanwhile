import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { Codex } from "../src/codex.js";
import { collieExtension, systemPrompt } from "../src/extension.js";

test("pi isolates Collie context and delivers user steering after waking wait", { timeout: 5000 }, async (t) => {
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
    const modelRuntime = await ModelRuntime.create({
      authPath: join(cwd, "auth.json"), modelsPath: null, refreshOnCreate: false,
    });
    await modelRuntime.setRuntimeApiKey("openai", "test-only");
    const model = modelRuntime.getModel("openai", "gpt-6.1-terra")!;
    const { session } = await createAgentSession({
      cwd, agentDir: cwd, settingsManager, resourceLoader: loader, modelRuntime, model,
      sessionManager: SessionManager.inMemory(cwd),
      tools: ["create_codex_session", "send_to_codex_session", "wait"],
    });
    try {
      assert.deepEqual(session.getActiveToolNames().sort(), ["create_codex_session", "send_to_codex_session", "wait"]);
      assert.ok(!session.systemPrompt.includes("SECRET_PROJECT_INSTRUCTIONS"));
      await session.bindExtensions({});
      let started!: () => void;
      const waiting = new Promise<void>((resolve) => { started = resolve; });
      t.mock.method(Codex.prototype, "wait", function (this: Codex, signal?: AbortSignal) {
        started();
        return this.inbox.wait(signal);
      });
      let calls = 0;
      let finalContext = "";
      session.agent.streamFunction = async (_model, context) => {
        finalContext = JSON.stringify(context);
        const first = ++calls === 1;
        const message: any = {
          role: "assistant", content: first ? [{ type: "toolCall", id: "w1", name: "wait", arguments: {} }]
            : [{ type: "text", text: "Got steering" }],
          api: model.api, provider: model.provider, model: model.id,
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: first ? "toolUse" : "stop", timestamp: Date.now(),
        };
        return {
          async *[Symbol.asyncIterator]() { yield { type: "done", reason: message.stopReason, message }; },
          result: async () => message,
        } as any;
      };
      const run = session.prompt("Wait for the worker");
      await waiting;
      await session.prompt("Change of plan", { streamingBehavior: "steer" });
      await run;
      assert.equal(calls, 2);
      assert.ok(finalContext.includes("Change of plan"));
      assert.ok(!finalContext.includes("SECRET_PROJECT_INSTRUCTIONS"));
      const messages = JSON.parse(finalContext).messages;
      assert.equal(messages.at(-2).role, "toolResult");
      assert.equal(messages.at(-1).role, "user");
    } finally { session.dispose(); }
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
