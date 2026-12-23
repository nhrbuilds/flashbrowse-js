import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Flashbrowse, FlashbrowseMcpClient, FlashbrowseMcpError } from "../packages/flashbrowse/dist/esm/index.js";
import { mcpClientDefaults } from "../packages/flashbrowse/dist/esm/services/mcp-client.js";

const skipOnWindows = process.platform === "win32";

async function makeServer() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "flashbrowse-mcp-client-"));
  const executable = path.join(directory, "flashbrowse");
  const script = `#!/bin/sh
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\\([0-9][0-9]*\\).*/\\1/p')
  case "$line" in
    *'"method":"initialize"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"fake-flashbrowse","version":"1.0.0"}}}\\n' "$id" ;;
    *'"method":"tools/list"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"tools":[{"name":"example"}]}}\\n' "$id" ;;
    *'"method":"tools/call"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"content":[{"type":"text","text":"example"}]}}\\n' "$id" ;;
    *'"method":"test/echo"'*)
      value=$(printf '%s' "$line" | sed -n 's/.*"value":"\\([^\"]*\\)".*/\\1/p')
      wait_time=0.001
      [ "$value" = slow ] && wait_time=0.03
      ( sleep "$wait_time"; printf '{"jsonrpc":"2.0","id":%s,"result":{"value":"%s"}}\\n' "$id" "$value"; printf '{"jsonrpc":"2.0","method":"test/response","params":{"value":"%s"}}\\n' "$value" ) &
      ;;
    *'"method":"test/hang"'*) ;;
    *'"method":"test/exit-after-response"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"value":"reply delivered before exit"}}\\n' "$id"; exit 0 ;;
    *'"method":"test/oversized"'*)
      printf '{"jsonrpc":"2.0","id":%s,"result":{"value":"' "$id"
      index=0
      while [ "$index" -lt 2048 ]; do printf x; index=$((index + 1)); done
      printf '"}}\\n'
      ;;
    *'"method":"test/large"'*)
      printf '{"jsonrpc":"2.0","id":%s,"result":{"value":"' "$id"
      head -c 1100000 /dev/zero | tr '\\000' x
      printf '"}}\\n'
      ;;
    *'"method":"test/kinded"'*) printf '{"jsonrpc":"2.0","id":%s,"error":{"code":-32603,"message":"action id [3] does not match the tree that was printed","data":{"kind":"action_tree_moved"}}}\\n' "$id" ;;
    *'"method":"test/malformed"'*) printf 'not json\\n' ;;
    *'"method":"notifications/cancelled"'*) printf '{"jsonrpc":"2.0","method":"test/cancelled","params":{"reason":"test cancellation"}}\\n' ;;
    *'"method":"notifications/initialized"'*) ;;
    *) printf '{"jsonrpc":"2.0","id":%s,"error":{"code":-32601,"message":"Unknown test method."}}\\n' "$id" ;;
  esac
done
wait
`;
  await writeFile(executable, script);
  await chmod(executable, 0o755);
  return { directory, executable };
}

function nextNotification(client, expectedMethod) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      client.off("notification", onNotification);
      reject(new Error(`Timed out waiting for ${expectedMethod}.`));
    }, 2_000);
    timeout.unref();
    const onNotification = (notification) => {
      if (notification.method !== expectedMethod) return;
      clearTimeout(timeout);
      client.off("notification", onNotification);
      resolve(notification);
    };
    client.on("notification", onNotification);
  });
}

test("reuses one initialized MCP process for generic concurrent requests and tools", { skip: skipOnWindows }, async () => {
  const { directory, executable } = await makeServer();
  try {
    const browser = new Flashbrowse({ binaryPath: executable });
    const client = await browser.startMcpClient();
    assert.ok(client instanceof FlashbrowseMcpClient);
    try {
      assert.equal((await client.initialize()).serverInfo.name, "fake-flashbrowse");
      assert.deepEqual(await client.listTools(), { tools: [{ name: "example" }] });
      assert.deepEqual(await client.callTool("example", { input: "value" }), {
        content: [{ type: "text", text: "example" }],
      });
      const cyclic = {};
      cyclic.self = cyclic;
      await assert.rejects(client.request("test/echo", { cyclic }), /JSON serializable/u);
      assert.deepEqual(await client.listTools(), { tools: [{ name: "example" }] });
      const order = [];
      let resolveBothNotifications;
      const bothNotifications = new Promise((resolve) => {
        resolveBothNotifications = resolve;
      });
      client.on("notification", (notification) => {
        if (notification.method === "test/response") {
          order.push(notification.params.value);
          if (order.length === 2) resolveBothNotifications();
        }
      });
      const slow = client.request("test/echo", { value: "slow", delay: 30 });
      const fast = client.request("test/echo", { value: "fast", delay: 1 });
      assert.deepEqual(await Promise.all([slow, fast]), [{ value: "slow" }, { value: "fast" }]);
      // The server writes a notification after the response of the same
      // request, so the slow notification can still be on the wire when the
      // response promise resolves: the reader may see the two lines in
      // separate chunks, and the promise continues before the second chunk
      // is read. Wait for both notifications instead of assuming they were
      // already delivered.
      await Promise.race([
        bothNotifications,
        new Promise((_resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("Timed out waiting for both test/response notifications.")),
            2_000
          );
          timer.unref();
        }),
      ]);
      assert.deepEqual(order, ["fast", "slow"]);
      const transportErrors = [];
      client.on("transportError", (error) => transportErrors.push(error));
      await client.close();
      assert.deepEqual(transportErrors, []);
    } finally {
      await client.close();
      assert.equal(client.child.exitCode, 0);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects timer limits that Node cannot represent before starting a process", { skip: skipOnWindows }, async () => {
  const { directory, executable } = await makeServer();
  try {
    await assert.rejects(
      new Flashbrowse({ binaryPath: executable }).startMcpClient({}, {}, { requestTimeoutMs: 2_147_483_648 }),
      /must not exceed/u,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("settles initialization when the MCP process exits immediately", { skip: skipOnWindows }, async () => {
  const { directory, executable } = await makeServer();
  try {
    await writeFile(executable, "#!/bin/sh\nexit 7\n");
    await chmod(executable, 0o755);
    const startedAt = Date.now();
    await assert.rejects(
      new Flashbrowse({ binaryPath: executable }).startMcpClient({}, {}, {
        initializeTimeoutMs: 1_000,
        shutdownTimeoutMs: 100,
      }),
      FlashbrowseMcpError,
    );
    assert.ok(Date.now() - startedAt < 1_000);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("delivers buffered MCP replies before reporting process exit", { skip: skipOnWindows }, async () => {
  const { directory, executable } = await makeServer();
  try {
    const client = await new Flashbrowse({ binaryPath: executable }).startMcpClient();
    const processExit = once(client, "exit");
    const result = await client.request("test/exit-after-response");
    assert.deepEqual(result, { value: "reply delivered before exit" });
    await processExit;
    await assert.rejects(client.request("test/echo"), /server exited unexpectedly/u);
    await client.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("cancels an in-flight MCP request when its AbortSignal fires", { skip: skipOnWindows }, async () => {
  const { directory, executable } = await makeServer();
  try {
    const client = await new Flashbrowse({ binaryPath: executable }).startMcpClient();
    const controller = new AbortController();
    const cancelled = nextNotification(client, "test/cancelled");
    const pending = client.request("test/hang", {}, { signal: controller.signal });
    controller.abort("test cancellation");
    await assert.rejects(pending, { name: "AbortError", message: "test cancellation" });
    assert.equal((await cancelled).params.reason, "test cancellation");
    await client.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rejects oversized and malformed MCP stdout frames", { skip: skipOnWindows }, async () => {
  const { directory, executable } = await makeServer();
  try {
    const oversizedClient = await new Flashbrowse({ binaryPath: executable }).startMcpClient({}, {}, { maxLineBytes: 1024 });
    await assert.rejects(oversizedClient.request("test/oversized"), (error) => {
      assert.ok(error instanceof FlashbrowseMcpError);
      assert.match(error.message, /exceeds the 1024 byte line limit/u);
      return true;
    });
    await oversizedClient.close();
    const malformedClient = await new Flashbrowse({ binaryPath: executable }).startMcpClient();
    await assert.rejects(malformedClient.request("test/malformed"), (error) => {
      assert.ok(error instanceof FlashbrowseMcpError);
      assert.match(error.message, /invalid JSON/u);
      return true;
    });
    await malformedClient.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("accepts default MCP responses larger than the request frame limit", { skip: skipOnWindows }, async () => {
  const { directory, executable } = await makeServer();
  try {
    const client = await new Flashbrowse({ binaryPath: executable }).startMcpClient();
    try {
      const result = await client.request("test/large");
      assert.equal(result.value.length, 1_100_000);
    } finally {
      await client.close();
    }

    const limitedClient = await new Flashbrowse({ binaryPath: executable }).startMcpClient({}, {}, {
      maxResponseLineBytes: 1_048_576,
    });
    try {
      await assert.rejects(limitedClient.request("test/large"), /exceeds the 1048576 byte line limit/u);
    } finally {
      await limitedClient.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("bounds close when a descendant keeps the stdio pipes open", { skip: skipOnWindows }, async () => {
  const { directory, executable } = await makeServer();
  const childPidFile = path.join(directory, "descendant.pid");
  let descendantPid;
  let client;
  try {
    const script = `#!/bin/sh
trap '' TERM
sleep 30 &
echo $! > "$FLASHBROWSE_TEST_CHILD_PID_FILE"
while IFS= read -r line; do
  case "$line" in
    *'"method":"initialize"'*) printf '%s\\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"close-fixture","version":"1.0.0"}}}' ;;
  esac
done
wait
`;
    await writeFile(executable, script);
    const env = { ...process.env, FLASHBROWSE_TEST_CHILD_PID_FILE: childPidFile };
    client = await new Flashbrowse({ binaryPath: executable }).startMcpClient({}, { env }, { shutdownTimeoutMs: 50 });
    descendantPid = Number((await readFile(childPidFile, "utf8")).trim());
    const startedAt = Date.now();
    await client.close();
    assert.ok(Date.now() - startedAt < 2_000, "close should finish after its bounded shutdown window");
    assert.equal(client.child.signalCode, "SIGKILL");
  } finally {
    await client?.close();
    if (Number.isSafeInteger(descendantPid) && descendantPid > 0) {
      try {
        process.kill(descendantPid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
    await rm(directory, { recursive: true, force: true });
  }
});

test("waits longer for initialize than the server's own startup probe", () => {
  // The server probes an attach endpoint before it answers `initialize`, and
  // that probe gives up on its own 15 second bound. A shorter client timeout
  // replaces the endpoint-named error with a generic timeout.
  assert.ok(mcpClientDefaults.initializeTimeoutMs > 15_000);
  assert.equal(mcpClientDefaults.initializeTimeoutMs, 20_000);
  assert.ok(mcpClientDefaults.requestTimeoutMs - 120_000 > 0, "tool calls keep a head start over the server's 120 second budget");
});

test("surfaces the stable error class the server sends", { skip: skipOnWindows }, async () => {
  const { directory, executable } = await makeServer();
  try {
    const client = await new Flashbrowse({ binaryPath: executable }).startMcpClient();
    try {
      await assert.rejects(client.request("test/kinded"), (error) => {
        assert.ok(error instanceof FlashbrowseMcpError);
        assert.equal(error.kind, "action_tree_moved");
        assert.deepEqual(error.data, { kind: "action_tree_moved" });
        assert.equal(error.code, -32603);
        return true;
      });
      // An error without a class stays readable and carries no kind, so a
      // caller can tell "the server named this" from "it did not".
      await assert.rejects(client.request("test/unknown"), (error) => {
        assert.ok(error instanceof FlashbrowseMcpError);
        assert.equal(error.code, -32601);
        assert.equal(error.kind, undefined);
        return true;
      });
    } finally {
      await client.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
