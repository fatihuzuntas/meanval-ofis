import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import type { Effort, KosuTanimi } from '@ofis/contracts';

export interface ClaudeMcpKaynagi {
  name: string;
  source: string;
}

export interface ClaudeAracSecenekleri {
  signal: AbortSignal;
  toolUseID: string;
  blockedPath?: string;
  title?: string;
  mcpServer?: ClaudeMcpKaynagi;
}

export type ClaudeAracYaniti = { behavior: 'allow' } | { behavior: 'deny'; message: string };
export type ClaudeCanUseTool = (
  ad: string, girdi: Record<string, unknown>, sec: ClaudeAracSecenekleri,
) => Promise<ClaudeAracYaniti>;

export type ClaudeKancaYaniti = {
  hookSpecificOutput?: {
    hookEventName: 'PreToolUse';
    permissionDecision: 'ask' | 'deny';
    permissionDecisionReason: string;
  };
};
export type ClaudePreToolUse = (
  girdi: unknown, aracId: string | undefined, sec: { signal: AbortSignal },
) => Promise<ClaudeKancaYaniti>;

export interface ClaudeSurecSecenekleri {
  command: string;
  args: string[];
  cwd?: string;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
}

/** Claude'un başlattığı stdio MCP sunucusu; `env` yalnız o çocuk sürece gider (initialize teslimiyle). */
export interface ClaudeStdioMcp {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/**
 * Finans çalışanının süreç içi MCP sunucusu (`ofis-finans`; spike S15). Her koşuya yeni örnek; çalışan finans değilse,
 * koşu `'is'` hassasiyetindeyse ya da bağlam hazır değilse null.
 */
export type FinansMcpCozucu = (t: KosuTanimi) => Promise<Record<string, McpSdkServerConfigWithInstance> | null>;

export interface ClaudeSdkSecenekleri {
  cwd?: string;
  additionalDirectories?: string[];
  model?: string;
  effort?: Effort;
  /** Prompt yazıldığı gibi gider: `@yol` genişlemesi ve slash dağıtımı yok (CLI ≥ 2.1.248; spike 09 §11.3). */
  verbatimPrompts?: true;
  systemPrompt: string | { type: 'preset'; preset: 'claude_code'; append: string };
  settingSources: ('user' | 'project')[];
  tools?: string[];
  strictMcpConfig?: true;
  mcpServers?: Record<string, ClaudeStdioMcp | McpSdkServerConfigWithInstance>;
  /** 'argv' (SDK varsayılanı) env'i Claude argv'sine yazar; yalnız 'initialize' kullanılır. */
  mcpServersDelivery?: 'initialize';
  persistSession?: boolean;
  settings: {
    disableClaudeAiConnectors: boolean;
    enableArtifact?: false;
    autoMemoryEnabled: false;
    attribution: false | { commit: ''; pr: '' };
    permissions?: { ask: string[] };
    /** Koşuya özel engel: listedeki sunucu süreci hiç başlamaz (spike: gömülü CLI 2.1.330). */
    deniedMcpServers?: { serverName: string }[];
  };
  permissionMode: 'default' | 'auto';
  /** Yalnız Claude in Chrome açma bayrağı (`--chrome`); başka bayrak geçilemez. */
  extraArgs?: { chrome: null };
  disallowedTools?: string[];
  canUseTool?: ClaudeCanUseTool;
  hooks?: { PreToolUse: { hooks: ClaudePreToolUse[]; onFailure: 'block' }[] };
  env: NodeJS.ProcessEnv;
  spawnClaudeCodeProcess: (sec: ClaudeSurecSecenekleri) => ChildProcessWithoutNullStreams;
  pathToClaudeCodeExecutable?: string;
  resume?: string;
  maxTurns: number;
  maxBudgetUsd?: number;
  abortController: AbortController;
}

export interface ClaudeSorgu extends AsyncIterable<unknown> {
  close(): void;
  initializationResult?(): Promise<unknown>;
  supportedModels?(): Promise<unknown>;
  /** Deneysel control `get_usage`: istem göndermez, model çağırmaz; ad değişirse kota bilinmiyor kalır. */
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?(sec?: { skipBehaviors?: boolean }): Promise<unknown>;
  /** Yalnız akış girdisinde: süren turu keser, oturum ve süreç sürer (spike 09 §11.4). */
  interrupt?(): Promise<unknown>;
  /** Yalnız akış girdisinde: bağlam doluluğu (salt okunur control isteği; plan 2.2). */
  getContextUsage?(): Promise<unknown>;
  /** Tipsiz runtime metodu: oturum içi /remote-control karşılığı (spike 12). */
  enableRemoteControl?(acik: boolean, ad?: string): Promise<unknown>;
}

/** Akış girdisinin kullanıcı mesajı (SDK `SDKUserMessage` alt kümesi). */
export interface ClaudeKullaniciMesaji {
  type: 'user';
  message: { role: 'user'; content: string };
  parent_tool_use_id: null;
}

export type ClaudeQuery = (girdi: {
  prompt: string | AsyncIterable<ClaudeKullaniciMesaji>;
  options: ClaudeSdkSecenekleri;
}) => ClaudeSorgu;
