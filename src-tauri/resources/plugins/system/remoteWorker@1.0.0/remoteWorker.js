var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// plugins-dev/remoteWorker/remoteWorker.ts
function describe() {
  return { id: "remoteWorker", version: "1.0.0", sources: ["site", "mock"] };
}
__name(describe, "describe");
function createQueue(cfg, services) {
  return cfg.source === "mock" ? mockQueue(cfg, services) : siteQueue(cfg, services);
}
__name(createQueue, "createQueue");
function siteQueue(_cfg, { invoke }) {
  return {
    async claim() {
      const task = await invoke("storage_queue_claim");
      if (!task) return null;
      return {
        taskId: task.id,
        projectId: task.projectId,
        projectName: task.projectName,
        leaseExpiresAt: task.leaseExpiresAt ?? null,
        pluginSet: task.pluginSet ?? null,
        payload: task.payload
      };
    },
    async progress(taskId, stepId, status, message) {
      await invoke("storage_queue_progress", { taskId, stepId, status, message: message ?? null });
    },
    async done(taskId, outFiles, totalCost, outFilesByNode) {
      await invoke("storage_queue_done", {
        taskId,
        outFiles,
        outFilesByNode: outFilesByNode && outFilesByNode.length > 0 ? outFilesByNode : null,
        totalCost
      });
    },
    async failed(taskId, error) {
      await invoke("storage_queue_failed", { taskId, error });
    },
    async release(taskId) {
      await invoke("storage_queue_release", { taskId });
    }
  };
}
__name(siteQueue, "siteQueue");
var LEASE_MINUTES = 15;
function mockQueue(cfg, { fs }) {
  const path = cfg.mockPath ?? "";
  async function readFile() {
    if (!path) throw new Error("[remoteWorker] mockPath \u043D\u0435 \u0437\u0430\u0434\u0430\u043D");
    if (!await fs.exists(path)) {
      const empty = { tasks: [] };
      await fs.write(path, JSON.stringify(empty, null, 2));
      return empty;
    }
    try {
      const parsed = JSON.parse(await fs.read(path));
      return { tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : [] };
    } catch (e) {
      throw new Error(`[remoteWorker] \u043C\u043E\u043A-\u043E\u0447\u0435\u0440\u0435\u0434\u044C \u043D\u0435 \u0447\u0438\u0442\u0430\u0435\u0442\u0441\u044F (${path}): ${e}`);
    }
  }
  __name(readFile, "readFile");
  async function update(taskId, patch) {
    const file = await readFile();
    const row = file.tasks.find((t) => t.taskId === taskId);
    if (!row) throw new Error(`[remoteWorker] \u0437\u0430\u0434\u0430\u0447\u0438 ${taskId} \u043D\u0435\u0442 \u0432 \u043C\u043E\u043A-\u043E\u0447\u0435\u0440\u0435\u0434\u0438`);
    patch(row);
    await fs.write(path, JSON.stringify(file, null, 2));
  }
  __name(update, "update");
  return {
    async claim() {
      const file = await readFile();
      const row = file.tasks.find((t) => t.status === "queued");
      if (!row) return null;
      row.status = "claimed";
      row.claimedBy = "local-mock";
      row.leaseExpiresAt = new Date(Date.now() + LEASE_MINUTES * 6e4).toISOString();
      await fs.write(path, JSON.stringify(file, null, 2));
      return {
        taskId: row.taskId,
        projectId: row.projectId,
        projectName: row.projectName,
        leaseExpiresAt: row.leaseExpiresAt,
        payload: row.payload
      };
    },
    async progress(taskId, stepId, status, message) {
      await update(taskId, (row) => {
        if (row.status === "claimed") row.status = "running";
        row.steps = [...row.steps ?? [], { stepId, status, message, at: (/* @__PURE__ */ new Date()).toISOString() }];
        row.leaseExpiresAt = new Date(Date.now() + LEASE_MINUTES * 6e4).toISOString();
      });
    },
    async done(taskId, outFiles, totalCost, outFilesByNode) {
      await update(taskId, (row) => {
        row.status = "done";
        row.outFiles = outFiles;
        row.outFilesByNode = outFilesByNode;
        row.totalCost = totalCost;
        row.leaseExpiresAt = null;
      });
    },
    async failed(taskId, error) {
      await update(taskId, (row) => {
        row.status = "failed";
        row.error = error;
        row.leaseExpiresAt = null;
      });
    },
    async release(taskId) {
      await update(taskId, (row) => {
        row.status = "queued";
        row.claimedBy = void 0;
        row.leaseExpiresAt = null;
      });
    }
  };
}
__name(mockQueue, "mockQueue");
export {
  createQueue,
  describe
};
