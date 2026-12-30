import { frameworkTest } from "../framework-project.js";
import { frameworkLogin, frameworkLogout } from "../framework-access.js";
import type { CommandSpec } from "../command.js";
import { table } from "../format.js";
import { clientCertificatesGet, clientCertificatesList } from "./client-certificates.js";
import { api, apiDescribe, apiList } from "./api.js";
import { wait, watch } from "./async.js";
import { chat, deactivate } from "./chat.js";
import { docsGet, docsSearch } from "./docs.js";
import { login, logout, status, use, whoami } from "./session.js";
import { init } from "./init.js";
import { fmt } from "./fmt.js";
import { setup } from "./setup.js";
import { limits } from "./limits.js";
import { limitsSet } from "./limits-set.js";
import { modelsList, modelsSetLimit } from "./models.js";
import { activate, apply, explain, pull, validate } from "./solution.js";
import { schema } from "./schema.js";
import { engagementPreview } from "./engagement.js";
import { publication, publish, discardDraft, rollback } from "./publication.js";
import { harnessClone, harnessDefault, harnessList, harnessNew, tenantCreate, tenantList } from "./tenants.js";
import { kbUpload, testRun, trace } from "./work.js";
import { testCompare, testReport } from "./test-reports.js";
import { kbDocuments, kbFiles, kbDownload } from "./documents.js";
import {
  kbOrderGateOff,
  kbOrderGateSet,
  kbOrderPreparation,
  kbOrderGuidePreview,
  kbOrderProfileCreate,
  kbOrderProfilePropagateSchema,
  kbOrderProfileRemove,
  kbOrderProfileSave,
  kbOrderSettingsSet,
  kbOrderSettingsShow,
} from "./kb-order-writes.js";
import { kbOrderCancelBatch, kbOrderReprepareBatch } from "./kb-order-batch.js";
import { kbOrderAffectedDocuments, kbOrderCollections, kbOrderPreparations, kbOrderReprepare } from "./kb-order-preparation.js";
import { kbOrderFindings, kbOrderJudge, kbOrderReprepareFindings } from "./kb-order-findings.js";
import { kbOrderBinding, kbOrderOrder, kbOrderOrders, kbOrderProfile, kbOrderProfiles, kbOrderStatus } from "./kb-orders.js";
import { dbConnections, dbInstance, dbQueries, dbRuns, dbTest, dbTestRun } from "./db.js";
import { dbConnectionCa, dbConnectionCreate, dbConnectionDelete, dbConnectionUpdate, dbLoginScript, dbSchema } from "./db-connections.js";
import { dbQueryDelete, dbQueryEnable, dbQueryDisable, dbQueryRename } from "./db-query-management.js";
import { secretsDelete, secretsList, secretsSet, variablesDelete, variablesGet, variablesList, variablesSet } from "./values.js";
import { loopCancel, loopIterations, loopPause, loopResume, loopStart, loopWatch, triggerIdentity } from "./loops.js";
import {
  artifactsExport,
  sandboxActivity,
  sandboxCat,
  sandboxFiles,
  sandboxList,
  sandboxLogs,
  sandboxReceipt,
  sandboxRefresh,
  sandboxSeed,
  sandboxValidate,
} from "./sandboxes.js";

const commandsList: CommandSpec = {
  name: "commands",
  tenantless: true,
  summary: "List every command, whether it is read-only, and its MCP tool.",
  readOnly: true,
  idempotent: true,
  mcpTool: false,
  async run() {
    const items = COMMANDS.map((c) => ({
      command: c.name,
      read_only: c.readOnly,
      destructive: Boolean(c.destructive),
      mcp_tool: c.mcpTool || null,
      summary: c.summary,
    }));
    return { data: { items }, text: table(items, ["command", "read_only", "mcp_tool", "summary"], 70) };
  },
};

const mcp: CommandSpec = {
  name: "mcp",
  tenantless: true,
  summary: "Serve the commands as MCP tools on stdio (for coding agents).",
  description: "Started by the agent's plugin (`cavelon mcp`); it does not return until the agent disconnects.",
  readOnly: false,
  mcpTool: false,
  options: { env: { type: "string", value: "<name>", description: "Start with env/<name>.yaml's tenant, solution and runtime bindings; --yolo stays bound to this environment." } },
  async run(ctx) {
    // An explicitly selected environment must exist before opening stdio;
    // otherwise the launcher waits forever instead of reporting its typo.
    if (ctx.globals.solutionEnv) await ctx.session();
    const { createMcpServer } = await import("../mcp.js");
    const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
    const server = createMcpServer(ctx.io, COMMANDS, {}, ctx.globals);
    const transport = new StdioServerTransport();
    // The agent ends the session by closing our stdin.
    const closed = new Promise<void>((resolve) => {
      server.onclose = () => resolve();
      ctx.io.stdin.on?.("end", () => resolve());
      ctx.io.stdin.on?.("close", () => resolve());
    });
    await server.connect(transport);
    await closed;
    await server.close().catch(() => undefined);
    return { data: undefined, text: "" };
  },
};

export const COMMANDS: CommandSpec[] = [
  setup,
  login,
  logout,
  whoami,
  use,
  status,
  limits,
  limitsSet,
  modelsList,
  modelsSetLimit,
  tenantCreate,
  tenantList,
  harnessList,
  harnessDefault,
  publication,
  publish,
  discardDraft,
  rollback,
  harnessNew,
  harnessClone,
  activate,
  deactivate,
  chat,
  init,
  frameworkLogin,
  frameworkLogout,
  frameworkTest,
  pull,
  validate,
  fmt,
  schema,
  apply,
  explain,
  engagementPreview,
  variablesList,
  variablesGet,
  variablesSet,
  variablesDelete,
  clientCertificatesList,
  clientCertificatesGet,
  secretsList,
  secretsSet,
  secretsDelete,
  apiList,
  apiDescribe,
  api,
  docsSearch,
  docsGet,
  wait,
  watch,
  kbUpload,
  kbDocuments,
  kbFiles,
  kbDownload,
  kbOrderProfiles,
  kbOrderCollections,
  kbOrderPreparations,
  kbOrderReprepare,
  kbOrderReprepareBatch,
  kbOrderCancelBatch,
  kbOrderAffectedDocuments,
  kbOrderProfile,
  kbOrderOrders,
  kbOrderOrder,
  kbOrderStatus,
  kbOrderBinding,
  kbOrderPreparation,
  kbOrderFindings,
  kbOrderJudge,
  kbOrderReprepareFindings,
  kbOrderGuidePreview,
  kbOrderProfileCreate,
  kbOrderProfileSave,
  kbOrderProfileRemove,
  kbOrderProfilePropagateSchema,
  kbOrderSettingsShow,
  kbOrderSettingsSet,
  kbOrderGateSet,
  kbOrderGateOff,
  testRun,
  testCompare,
  testReport,
  trace,
  dbInstance,
  dbConnections,
  dbConnectionCreate,
  dbConnectionUpdate,
  dbConnectionDelete,
  dbConnectionCa,
  dbLoginScript,
  dbSchema,
  dbQueries,
  dbQueryDelete,
  dbQueryEnable,
  dbQueryDisable,
  dbQueryRename,
  dbRuns,
  dbTest,
  dbTestRun,
  loopStart,
  loopCancel,
  loopWatch,
  loopIterations,
  loopPause,
  loopResume,
  triggerIdentity,
  sandboxList,
  sandboxValidate,
  sandboxFiles,
  sandboxCat,
  sandboxActivity,
  sandboxLogs,
  sandboxReceipt,
  sandboxSeed,
  sandboxRefresh,
  artifactsExport,
  commandsList,
  mcp,
];
