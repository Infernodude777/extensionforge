// ── LLM Client ── All Ollama/LM Studio calls happen here (browser-side) ──
// This runs in the USER's browser, so it CAN reach localhost.

const LLM_TIMEOUT_MS = 120_000;

export async function checkConnection(providerUrl: string): Promise<{
  connected: boolean;
  models: string[];
  error?: string;
}> {
  try {
    const resp = await fetch(`${providerUrl}/models`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    const models = (data.data || []).map((m: any) => m.id);
    return { connected: true, models };
  } catch (e: any) {
    const msg = e.message || "Unknown error";
    // Translate common errors to human-readable (#19)
    if (msg.includes("Failed to fetch") || msg.includes("NetworkError"))
      return { connected: false, models: [], error: "Cannot reach server. Is Ollama/LM Studio running?" };
    if (msg.includes("CORS") || msg.includes("cors"))
      return { connected: false, models: [], error: "CORS blocked. Check server configuration." };
    if (msg.includes("timeout") || msg.includes("TimeoutError"))
      return { connected: false, models: [], error: "Connection timed out after 5s." };
    return { connected: false, models: [], error: msg };
  }
}

// Retry with exponential backoff for network errors (#2)
async function fetchWithRetry(
  url: string,
  init: RequestInit,
  maxRetries = 2
): Promise<Response> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const resp = await fetch(url, init);
      if (resp.status === 429) {
        // Rate limiting (#20) -- wait and retry
        const wait = Math.min(2000 * (attempt + 1), 8000);
        await new Promise(r => setTimeout(r, wait));
        continue;
      }
      return resp;
    } catch (e: any) {
      lastError = e;
      if (e.name === "AbortError") throw e; // Don't retry aborts
      if (attempt < maxRetries) {
        const wait = 1000 * Math.pow(2, attempt);
        await new Promise(r => setTimeout(r, wait));
      }
    }
  }
  throw lastError || new Error("Request failed after retries");
}

export interface LLMGenerateOptions {
  temperature?: number;
  maxTokens?: number;
}

export async function llmGenerate(
  providerUrl: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal,
  opts?: LLMGenerateOptions
): Promise<string> {
  const timeout = AbortSignal.timeout(LLM_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  const start = performance.now();
  const resp = await fetchWithRetry(`${providerUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: combined,
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: opts?.temperature ?? 0.3,
      max_tokens: opts?.maxTokens ?? 8192,
    }),
  });

  if (!resp.ok) {
    const text = await resp.text();
    // Human-readable errors (#19)
    if (resp.status === 404) throw new Error(`Model "${model}" not found. Is it pulled?`);
    if (resp.status === 503) throw new Error("Server overloaded. Try again in a moment.");
    throw new Error(`LLM error ${resp.status}: ${text.slice(0, 200)}`);
  }

  const data = await resp.json();
  const content = data.choices?.[0]?.message?.content || "";
  if (!content.trim()) {
    throw new Error("LLM returned an empty response. The model may be overloaded or the prompt too complex.");
  }

  return content;
}

// ── Helpers ──

function extractJSON(raw: string): string {
  let s = raw.trim();
  const fenceMatch = s.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenceMatch) s = fenceMatch[1].trim();
  const start = s.indexOf("{");
  if (start === -1) return s;
  let depth = 0, inString = false, escape = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (escape) { escape = false; continue; }
    if (ch === "\\") { escape = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === "{") depth++;
    else if (ch === "}") { depth--; if (depth === 0) return s.slice(start, i + 1); }
  }
  return s.slice(start);
}

function stripCodeFences(raw: string): string {
  let s = raw.trim();
  const fenceMatch = s.match(/```(?:\w+)?\s*\n?([\s\S]*?)```/);
  if (fenceMatch) s = fenceMatch[1].trim();
  return s;
}

// ── Validation ──

const KNOWN_MV3_PERMISSIONS = new Set([
  "activeTab", "alarms", "background", "bookmarks", "browsingData",
  "clipboardRead", "clipboardWrite", "contentSettings", "contextMenus",
  "cookies", "debugger", "declarativeContent", "declarativeNetRequest",
  "declarativeNetRequestFeedback", "declarativeNetRequestWithHostAccess",
  "desktopCapture", "downloads", "fontSettings", "gcm", "geolocation",
  "history", "identity", "idle", "management", "nativeMessaging",
  "notifications", "offscreen", "pageCapture", "power", "printerProvider",
  "printing", "printingMetrics", "privacy", "proxy", "readingList",
  "runtime", "scripting", "search", "sessions", "sidePanel", "storage",
  "system.cpu", "system.display", "system.memory", "system.storage",
  "tabCapture", "tabGroups", "tabs", "topSites", "tts", "ttsEngine",
  "unlimitedStorage", "webAuthenticationProxy", "webNavigation", "webRequest",
]);

function validateManifest(content: string, allFiles: Record<string, string>): string[] {
  const errors: string[] = [];
  try {
    const m = JSON.parse(content);
    if (m.manifest_version !== 3) errors.push("manifest_version must be 3");
    if (!m.name) errors.push("name is required");
    if (!m.version) errors.push("version is required");
    if (!m.description) errors.push("description is empty (#16)"); // #16
    if (m.description && m.description.length > 132) errors.push(`description too long (${m.description.length}/132)`);
    if (m.background?.scripts) errors.push("MV3: use service_worker, not background.scripts");
    if (m.background?.persistent !== undefined) errors.push("MV3: background.persistent not supported");
    for (const p of (m.permissions || [])) {
      if (!KNOWN_MV3_PERMISSIONS.has(p)) errors.push(`Unknown permission: "${p}"`);
    }
    // Cross-reference: files in manifest must exist (#3 from prev)
    if (m.background?.service_worker && !allFiles[m.background.service_worker]) {
      errors.push(`Manifest references "${m.background.service_worker}" but file was not generated`);
    }
    if (m.content_scripts) {
      for (const cs of m.content_scripts) {
        for (const js of (cs.js || [])) {
          if (!allFiles[js]) errors.push(`Manifest references content script "${js}" but file was not generated`);
        }
        for (const css of (cs.css || [])) {
          if (!allFiles[css]) errors.push(`Manifest references content CSS "${css}" but file was not generated`);
        }
      }
    }
    if (m.action?.default_popup && !allFiles[m.action.default_popup]) {
      errors.push(`Manifest references popup "${m.action.default_popup}" but file was not generated`);
    }
    // Broad permission warning (#15)
    if (m.content_scripts?.some((cs: any) => cs.matches?.includes("<all_urls>"))) {
      errors.push("Warning: content_script matches <all_urls> (very broad)");
    }
    // Validate host_permissions format (#11)
    for (const hp of (m.host_permissions || [])) {
      if (!hp.match(/^(\*|https?|ftp):\/\//) && hp !== "<all_urls>") {
        errors.push(`Invalid host_permission pattern: "${hp}"`);
      }
    }
  } catch (e: any) {
    errors.push(`Invalid JSON: ${e.message}`);
  }
  return errors;
}

function validateJS(content: string, filename: string): string[] {
  const errors: string[] = [];
  if (content.includes("eval(")) errors.push(`${filename}: eval() CSP violation`);
  if (content.includes("document.write(")) errors.push(`${filename}: document.write() not allowed`);
  if (content.includes("new Function(")) errors.push(`${filename}: new Function() CSP violation`);

  // Permission-API cross-check (#12, #13, #14)
  // These are warnings, not hard errors -- appended as "Warning:"
  if (content.includes("chrome.storage") && filename !== "manifest.json") {
    // We'll check manifest separately in the pipeline
  }

  let braces = 0, brackets = 0, parens = 0;
  let inStr: string | null = null, esc = false, inLine = false, inBlock = false;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i], next = content[i + 1];
    if (esc) { esc = false; continue; }
    if (ch === "\\") { esc = true; continue; }
    if (inLine) { if (ch === "\n") inLine = false; continue; }
    if (inBlock) { if (ch === "*" && next === "/") { inBlock = false; i++; } continue; }
    if (inStr) { if (ch === inStr) inStr = null; continue; }
    if (ch === "/" && next === "/") { inLine = true; continue; }
    if (ch === "/" && next === "*") { inBlock = true; i++; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { inStr = ch; continue; }
    if (ch === "{") braces++; if (ch === "}") braces--;
    if (ch === "[") brackets++; if (ch === "]") brackets--;
    if (ch === "(") parens++; if (ch === ")") parens--;
  }
  if (braces !== 0) errors.push(`${filename}: Mismatched braces`);
  if (brackets !== 0) errors.push(`${filename}: Mismatched brackets`);
  if (parens !== 0) errors.push(`${filename}: Mismatched parentheses`);

  if (filename === "background.js") {
    if (content.includes("chrome.browserAction")) errors.push(`${filename}: use chrome.action (MV3)`);
    if (content.includes("getBackgroundPage")) errors.push(`${filename}: getBackgroundPage unavailable in MV3`);
    // #25: background.js shouldn't use DOM APIs
    if (content.includes("document.getElementById") || content.includes("document.querySelector") || content.includes("document.body")) {
      errors.push(`${filename}: DOM APIs (document.*) unavailable in service worker`);
    }
    if (content.includes("window.") && !content.includes("// window")) {
      errors.push(`${filename}: "window" unavailable in service worker`);
    }
  }
  return errors;
}

function validateHTML(content: string, filename: string): string[] {
  const errors: string[] = [];
  const handlers = content.match(/\bon\w+\s*=\s*"/g);
  if (handlers) errors.push(`${filename}: ${handlers.length} inline handler(s) -- CSP violation`);
  const inlineScripts = content.match(/<script(?!.*src)[^>]*>[\s\S]*?<\/script>/gi);
  if (inlineScripts) {
    for (const s of inlineScripts) {
      if (s.replace(/<\/?script[^>]*>/gi, "").trim().length > 0) {
        errors.push(`${filename}: Inline script -- CSP violation`);
        break;
      }
    }
  }
  // #24: Check for DOCTYPE and charset
  if (filename === "popup.html") {
    if (!content.trim().toLowerCase().startsWith("<!doctype")) errors.push(`${filename}: Missing <!DOCTYPE html>`);
    if (!content.includes("charset")) errors.push(`${filename}: Missing meta charset`);
    // #10: Check popup.html references popup.js
    if (!content.includes("popup.js") && !content.includes("popup.min.js")) {
      errors.push(`${filename}: No <script src="popup.js"> found`);
    }
  }
  return errors;
}

function validateCSS(content: string, filename: string): string[] {
  const errors: string[] = [];
  // #9: Basic CSS validation
  let braces = 0;
  for (const ch of content) {
    if (ch === "{") braces++;
    if (ch === "}") braces--;
  }
  if (braces !== 0) errors.push(`${filename}: Mismatched CSS braces`);
  return errors;
}

// Cross-file permission checks (#12, #13, #14)
function crossFilePermissionCheck(files: Record<string, string>): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  let manifest: any = null;
  try { manifest = JSON.parse(files["manifest.json"] || "{}"); } catch { return errors; }
  const perms = new Set(manifest.permissions || []);

  for (const [name, content] of Object.entries(files)) {
    if (name === "manifest.json" || !name.endsWith(".js")) continue;
    const warns: string[] = [];
    if (content.includes("chrome.storage") && !perms.has("storage")) {
      warns.push(`${name}: uses chrome.storage but "storage" permission missing`);
    }
    if (content.includes("chrome.tabs.") && !perms.has("tabs") && !perms.has("activeTab")) {
      warns.push(`${name}: uses chrome.tabs but "tabs"/"activeTab" permission missing`);
    }
    if (content.includes("chrome.contextMenus") && !perms.has("contextMenus")) {
      warns.push(`${name}: uses chrome.contextMenus but "contextMenus" permission missing`);
    }
    if (content.includes("chrome.notifications") && !perms.has("notifications")) {
      warns.push(`${name}: uses chrome.notifications but "notifications" permission missing`);
    }
    if (warns.length) errors[name] = [...(errors[name] || []), ...warns];
  }
  return errors;
}

export function validateFiles(files: Record<string, string>): Record<string, string[]> {
  const allErrors: Record<string, string[]> = {};
  for (const [name, content] of Object.entries(files)) {
    let errs: string[] = [];
    if (name === "manifest.json") errs = validateManifest(content, files);
    else if (name.endsWith(".js")) errs = validateJS(content, name);
    else if (name.endsWith(".html")) errs = validateHTML(content, name);
    else if (name.endsWith(".css")) errs = validateCSS(content, name);
    if (errs.length > 0) allErrors[name] = errs;
  }
  // Cross-file permission checks
  const crossErrors = crossFilePermissionCheck(files);
  for (const [k, v] of Object.entries(crossErrors)) {
    allErrors[k] = [...(allErrors[k] || []), ...v];
  }
  return allErrors;
}

// ── Model Benchmarking ──

export interface BenchmarkResult {
  modelId: string;
  modelName: string;
  status: "pending" | "running" | "done" | "error";
  latencyMs: number;
  tokensPerSecond: number;
  outputLength: number;
  qualityScore: number;
  qualityMax: number;
  qualityDetails: string[];
  rawOutput: string;
  error?: string;
}

export async function runBenchmark(
  providerUrl: string,
  modelId: string,
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal
): Promise<BenchmarkResult> {
  const start = performance.now();
  try {
    const timeout = AbortSignal.timeout(60_000); // 60s for benchmark
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    const resp = await fetch(`${providerUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: combined,
      body: JSON.stringify({
        model: modelId,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.3,
        max_tokens: 2048,
      }),
    });

    if (!resp.ok) {
      const text = await resp.text();
      if (resp.status === 404) throw new Error(`Model not pulled`);
      throw new Error(`HTTP ${resp.status}: ${text.slice(0, 100)}`);
    }

    const data = await resp.json();
    const content = data.choices?.[0]?.message?.content || "";
    const latencyMs = Math.round(performance.now() - start);
    const outputLength = content.length;
    // Rough tokens estimate: ~4 chars per token
    const estTokens = Math.max(1, Math.round(outputLength / 4));
    const tokensPerSecond = Math.round((estTokens / latencyMs) * 1000);

    // Import scoring function dynamically to avoid circular deps
    const { scoreBenchmarkOutput } = await import("./constants");
    const quality = scoreBenchmarkOutput(content);

    return {
      modelId,
      modelName: "",
      status: "done",
      latencyMs,
      tokensPerSecond,
      outputLength,
      qualityScore: quality.score,
      qualityMax: quality.maxScore,
      qualityDetails: quality.details,
      rawOutput: content,
    };
  } catch (e: any) {
    const latencyMs = Math.round(performance.now() - start);
    return {
      modelId,
      modelName: "",
      status: "error",
      latencyMs,
      tokensPerSecond: 0,
      outputLength: 0,
      qualityScore: 0,
      qualityMax: 10,
      qualityDetails: [],
      rawOutput: "",
      error: e.name === "AbortError" ? "Cancelled" : e.message,
    };
  }
}

// ── Complexity Estimator (F5) ──

export interface ComplexityEstimate {
  level: "simple" | "medium" | "complex";
  fileCount: string;
  estimatedTime: string;
  reasons: string[];
}

export function estimateComplexity(idea: string, uiTypes: string[]): ComplexityEstimate {
  const lower = idea.toLowerCase();
  const reasons: string[] = [];
  let score = 0;

  if (uiTypes.includes("popup")) { score += 1; reasons.push("Popup UI"); }
  if (uiTypes.includes("context_menu")) { score += 1; reasons.push("Context menu"); }
  if (uiTypes.includes("keyboard_shortcut")) { score += 1; reasons.push("Keyboard shortcut"); }
  if (lower.includes("storage") || lower.includes("save") || lower.includes("remember") || lower.includes("persist")) { score += 1; reasons.push("Data persistence"); }
  if (lower.includes("api") || lower.includes("fetch") || lower.includes("request") || lower.includes("http")) { score += 2; reasons.push("External API calls"); }
  if (lower.includes("setting") || lower.includes("option") || lower.includes("config") || lower.includes("preference")) { score += 1; reasons.push("Settings/configuration"); }
  if (lower.includes("inject") || lower.includes("modify") || lower.includes("change") || lower.includes("transform")) { score += 1; reasons.push("Page modification"); }
  if (lower.includes("regex") || lower.includes("parse") || lower.includes("extract")) { score += 1; reasons.push("Text processing"); }
  if (lower.match(/\b(tab|tabs)\b/)) { score += 1; reasons.push("Tab management"); }
  if (lower.includes("notification")) { score += 1; reasons.push("Notifications"); }

  if (score <= 2) return { level: "simple", fileCount: "2-3 files", estimatedTime: "~30s", reasons };
  if (score <= 4) return { level: "medium", fileCount: "4-5 files", estimatedTime: "~60s", reasons };
  return { level: "complex", fileCount: "5-7 files", estimatedTime: "~90s", reasons };
}

// ── Spec type ──

export interface ExtensionSpec {
  name: string;
  description: string;
  permissions: string[];
  host_permissions: string[];
  has_content_script: boolean;
  has_background: boolean;
  has_popup: boolean;
  content_script_matches: string[];
  manifest_version: 3;
  key_behaviors: string[];
}

function validateSpec(spec: any): spec is ExtensionSpec {
  return (
    typeof spec.name === "string" && spec.name.length > 0 &&
    typeof spec.description === "string" &&
    Array.isArray(spec.permissions) &&
    Array.isArray(spec.host_permissions) &&
    typeof spec.has_content_script === "boolean" &&
    typeof spec.has_background === "boolean" &&
    typeof spec.has_popup === "boolean" &&
    Array.isArray(spec.content_script_matches) &&
    Array.isArray(spec.key_behaviors)
  );
}

// ── Extension Templates (F1) ──

export const EXTENSION_TEMPLATES = [
  {
    name: "Dark Mode Toggle",
    idea: "A dark mode toggle for any website. Clicking the popup button inverts colors and reduces brightness. Remember preferences per domain using chrome.storage. Add a keyboard shortcut Ctrl+Shift+D.",
    uiTypes: ["popup", "keyboard_shortcut"],
    targetPages: "all",
    icon: "🌙",
  },
  {
    name: "Tab Manager",
    idea: "A popup that shows all open tabs grouped by domain. Let users close duplicates, search tabs by title, and save current tab groups as named sessions for later. Use chrome.storage for saved sessions.",
    uiTypes: ["popup"],
    targetPages: "all",
    icon: "📑",
  },
  {
    name: "Clipboard Manager",
    idea: "Track clipboard history. When the user copies text on any page, save it. Show the last 20 clips in a popup with one-click re-copy. Add a search box. Store with chrome.storage.local.",
    uiTypes: ["popup"],
    targetPages: "all",
    icon: "📋",
  },
  {
    name: "Page Highlighter",
    idea: "Let users highlight text on any webpage in 4 colors (yellow, green, blue, pink) via a popup color picker or right-click context menu. Save highlights per URL using chrome.storage. Restore highlights on revisit.",
    uiTypes: ["popup", "context_menu"],
    targetPages: "all",
    icon: "🖍️",
  },
  {
    name: "Reading Timer",
    idea: "Show a small floating badge on every page counting how long you've been reading. Track total daily reading time. Show a popup with today's stats and a weekly chart. Use chrome.storage for history.",
    uiTypes: ["popup"],
    targetPages: "all",
    icon: "⏱️",
  },
  {
    name: "Quick Notes",
    idea: "A popup notepad that saves per-tab notes. When you open the popup on a page, it shows your notes for that URL. Supports markdown-like formatting (bold, bullet points). Auto-saves with chrome.storage.",
    uiTypes: ["popup"],
    targetPages: "all",
    icon: "📝",
  },
  {
    name: "Link Saver",
    idea: "Right-click any link to save it for later. Popup shows all saved links organized by date with tags. Can export as JSON. Search and filter links. Uses chrome.storage.local.",
    uiTypes: ["popup", "context_menu"],
    targetPages: "all",
    icon: "🔗",
  },
  {
    name: "Ad Element Hider",
    idea: "Click elements on any page to hide them permanently. The popup shows a list of hidden elements per domain with undo. Persist rules with chrome.storage. Inject a content script that hides matching CSS selectors.",
    uiTypes: ["popup"],
    targetPages: "all",
    icon: "🚫",
  },
] as const;

// ── Refinement Pipeline (F3) ──

export async function runRefinementPipeline(
  existingFiles: Record<string, string>,
  instruction: string,
  model: string,
  providerUrl: string,
  onEvent: PhaseCallback,
  signal: AbortSignal,
  opts?: LLMGenerateOptions
): Promise<{ files: Record<string, string>; errors: Record<string, string[]> }> {
  onEvent("phase", { phase: "spec", status: "active", message: "Analyzing changes..." });

  const fileList = Object.entries(existingFiles)
    .filter(([n]) => n !== "README.md")
    .map(([n, c]) => `--- ${n} ---\n${c}`)
    .join("\n\n");

  const planSys = `You are an expert Chrome Extension developer. Given existing extension files and a change request, output a JSON object with:
- changes: array of { file: string, action: "modify" | "create" | "delete", description: string }
Output ONLY valid JSON.`;

  const planRaw = await llmGenerate(providerUrl, model, planSys, `EXISTING FILES:\n${fileList.slice(0, 4000)}\n\nCHANGE REQUEST: ${instruction}`, signal, opts);
  let plan: any;
  try {
    plan = JSON.parse(extractJSON(planRaw));
  } catch {
    plan = { changes: [{ file: "all", action: "modify", description: instruction }] };
  }

  onEvent("phase", { phase: "spec", status: "done", message: `${plan.changes?.length || 1} changes planned` });
  onEvent("phase", { phase: "codegen", status: "active", message: "Applying changes..." });

  const files = { ...existingFiles };

  for (const change of (plan.changes || [])) {
    if (change.action === "delete" && files[change.file]) {
      delete files[change.file];
      onEvent("log", { message: `Deleted ${change.file}` });
      continue;
    }

    const sys = `You are an expert Chrome Extension developer. Modify the file below according to the instruction. Output ONLY the complete updated file. No markdown fences, no explanation.
INSTRUCTION: ${change.description || instruction}
ALL FILES CONTEXT:\n${Object.entries(files).filter(([n]) => n !== "README.md").map(([n, c]) => `--- ${n} (${c.length} chars) ---`).join("\n")}`;

    const content = files[change.file] || "";
    const raw = await llmGenerate(providerUrl, model, sys, `FILE: ${change.file}\nCURRENT CONTENT:\n${content}\n\nModify this file according to the instruction.`, signal, opts);
    files[change.file] = stripCodeFences(raw);
    onEvent("log", { message: `Updated ${change.file}` });
  }

  // Update manifest if files were added/removed
  if (files["manifest.json"]) {
    const sys = `Update this manifest.json to correctly reference all existing files. Output ONLY the updated manifest.json. No markdown fences.`;
    const fileNames = Object.keys(files).filter(f => f !== "README.md" && f !== "manifest.json");
    const raw = await llmGenerate(providerUrl, model, sys, `MANIFEST:\n${files["manifest.json"]}\n\nFILES THAT EXIST: ${fileNames.join(", ")}`, signal, opts);
    files["manifest.json"] = stripCodeFences(raw);
  }

  onEvent("phase", { phase: "codegen", status: "done", message: "Changes applied" });

  // Validate
  onEvent("phase", { phase: "validate", status: "active", message: "Validating..." });
  let errors = validateFiles(files);
  const count = Object.values(errors).reduce((s, e) => s + e.length, 0);
  onEvent("phase", { phase: "validate", status: "done", message: `${count} issue${count !== 1 ? "s" : ""}` });

  // Repair
  onEvent("phase", { phase: "repair", status: "active", message: count > 0 ? "Repairing..." : "Clean" });
  if (count > 0) {
    // Parallel repair (#17)
    const repairPromises = Object.entries(errors).map(async ([filename, errs]) => {
      const sys = `Fix ONLY the listed errors. Output ONLY the corrected file. No fences, no explanation.`;
      const prompt = `FILE: ${filename}\n${files[filename]}\n\nERRORS:\n${errs.join("\n")}`;
      const fixed = await llmGenerate(providerUrl, model, sys, prompt, signal, opts);
      files[filename] = stripCodeFences(fixed);
    });
    await Promise.all(repairPromises);
    errors = validateFiles(files);
  }
  const remaining = Object.values(errors).reduce((s, e) => s + e.length, 0);
  onEvent("phase", { phase: "repair", status: remaining > 0 ? "warning" : "done", message: remaining > 0 ? `${remaining} remaining` : "Clean" });

  onEvent("phase", { phase: "package", status: "done", message: "Ready" });

  return { files, errors };
}

// ── Main Generation Pipeline ──

export type PhaseCallback = (event: string, data: any) => void;

export async function runPipeline(
  idea: string,
  targetPages: string,
  customDomains: string,
  uiTypes: string[],
  model: string,
  providerUrl: string,
  onEvent: PhaseCallback,
  signal: AbortSignal,
  opts?: LLMGenerateOptions
): Promise<{
  spec: ExtensionSpec;
  files: Record<string, string>;
  errors: Record<string, string[]>;
}> {
  // Phase 1: Spec
  onEvent("phase", { phase: "spec", status: "active", message: "Generating specification..." });

  const specSystem = `You are an expert Chrome Extension developer. Given a user's idea, output a JSON specification with these exact fields:
- name: string (short, descriptive, max 45 chars)
- description: string (clear purpose statement, max 132 chars)
- permissions: array of ONLY the minimum required Chrome MV3 permissions from this list: ${Array.from(KNOWN_MV3_PERMISSIONS).join(", ")}
- host_permissions: array of URL match patterns (e.g. ["*://*.github.com/*"]), or [] if none needed
- has_content_script: boolean (true if you need to inject into pages)
- has_background: boolean (true if you need event listeners, alarms, or message passing)
- has_popup: boolean (true if there's a toolbar popup UI)
- content_script_matches: array of URL match patterns for content scripts
- manifest_version: always 3
- key_behaviors: array of 3-8 plain-English descriptions of what each component must do
Output ONLY valid JSON. No markdown, no explanation.`;

  const domains = targetPages === "custom" ? ` (domains: ${customDomains})` : "";
  const specUser = `Extension idea: ${idea}\nTarget pages: ${targetPages}${domains}\nUI: ${uiTypes.join(", ")}`;

  const specRaw = await llmGenerate(providerUrl, model, specSystem, specUser, signal, opts);
  let spec: ExtensionSpec;
  try {
    const parsed = JSON.parse(extractJSON(specRaw));
    if (!validateSpec(parsed)) throw new Error("Missing required fields");
    spec = parsed;
  } catch {
    onEvent("log", { message: "JSON parse failed, retrying..." });
    try {
      const retry = await llmGenerate(providerUrl, model, specSystem,
        `Your previous output was invalid JSON or had missing fields:\n${specRaw.slice(0, 1000)}\n\nFix and output ONLY valid JSON with ALL required fields.`, signal, opts);
      const parsed2 = JSON.parse(extractJSON(retry));
      if (!validateSpec(parsed2)) throw new Error("Spec still missing required fields after retry");
      spec = parsed2;
    } catch (e2: any) {
      onEvent("phase", { phase: "spec", status: "error", message: "Failed to parse spec" });
      throw new Error(`Could not parse spec from LLM after 2 attempts: ${e2.message}`);
    }
  }

  spec.manifest_version = 3;

  // Show spec details before proceeding (#38)
  onEvent("phase", { phase: "spec", status: "done", message: `${spec.name}` });
  onEvent("log", { message: `Name: ${spec.name}` });
  onEvent("log", { message: `Description: ${spec.description}` });
  onEvent("log", { message: `Permissions: ${spec.permissions.join(", ") || "none"}` });
  onEvent("log", { message: `Files: ${[spec.has_popup && "popup", spec.has_background && "background", spec.has_content_script && "content"].filter(Boolean).join(", ")}` });

  // Phase 2: Code Generation
  onEvent("phase", { phase: "codegen", status: "active", message: "Generating files..." });
  const files: Record<string, string> = {};

  const genFile = async (filename: string, extraContext?: string) => {
    const start = performance.now();
    const sys = `You are an expert Chrome Extension developer. Generate the ${filename} file for a Manifest V3 Chrome Extension.
SPEC: ${JSON.stringify(spec, null, 2)}

RULES:
- Manifest V3 ONLY (no MV2 patterns)
- No eval(), no inline handlers, no inline scripts (CSP)
- background.js = service_worker (no DOM APIs: no document.*, no window.*)
- All chrome.* calls must check chrome.runtime.lastError
- Modern JS: const/let, arrow functions, async/await
- Use "action" not "browser_action"
- popup.html must have <!DOCTYPE html>, <meta charset="UTF-8">, link popup.css and popup.js
- Output ONLY raw file content. No markdown fences, no explanation.${extraContext ? "\n\n" + extraContext : ""}`;

    const raw = await llmGenerate(providerUrl, model, sys, `Generate the complete ${filename} file.`, signal, opts);
    const elapsed = Math.round(performance.now() - start);
    onEvent("log", { message: `Generated ${filename} (${elapsed}ms)` }); // #21
    return stripCodeFences(raw);
  };

  // Generate manifest first
  files["manifest.json"] = await genFile("manifest.json");

  // Parallel generation for independent files (#5 from prev)
  const parallelTasks: Promise<void>[] = [];

  if (spec.has_content_script) {
    parallelTasks.push(
      genFile("content.js", `The manifest references this as a content_script.`).then(c => { files["content.js"] = c; })
    );
    // #23: Generate content.css if content script modifies DOM
    if (idea.toLowerCase().match(/style|color|theme|dark|light|css|layout|font|highlight/)) {
      parallelTasks.push(
        genFile("content.css", `Styles for the content script injection.`).then(c => { files["content.css"] = c; })
      );
    }
  }
  if (spec.has_background) {
    parallelTasks.push(
      genFile("background.js", `The manifest references this as the service_worker. NO DOM APIs (document/window).`).then(c => { files["background.js"] = c; })
    );
  }

  await Promise.all(parallelTasks);

  if (spec.has_popup) {
    const ctx = `Other files:\n- manifest.json (generated)\n${spec.has_background ? "- background.js (generated)\n" : ""}${spec.has_content_script ? "- content.js (generated)\n" : ""}`;
    files["popup.html"] = await genFile("popup.html", ctx);

    const popupCtx = `popup.html:\n${files["popup.html"].slice(0, 600)}\n${ctx}`;
    const popupTasks: Promise<void>[] = [];
    popupTasks.push(genFile("popup.js", popupCtx).then(c => { files["popup.js"] = c; }));
    popupTasks.push(genFile("popup.css", `popup.html:\n${files["popup.html"].slice(0, 500)}`).then(c => { files["popup.css"] = c; }));
    await Promise.all(popupTasks);
  }

  onEvent("phase", { phase: "codegen", status: "done", message: `${Object.keys(files).length} files` });

  // Phase 3: Validation
  onEvent("phase", { phase: "validate", status: "active", message: "Validating..." });
  let errors = validateFiles(files);
  // Deduplicate errors (#3)
  for (const key of Object.keys(errors)) {
    errors[key] = Array.from(new Set(errors[key]));
  }
  const initialCount = Object.values(errors).reduce((s, e) => s + e.length, 0);
  onEvent("phase", { phase: "validate", status: "done", message: `${initialCount} issue${initialCount !== 1 ? "s" : ""}` });

  // Phase 4: Repair
  onEvent("phase", { phase: "repair", status: "active", message: initialCount > 0 ? "Repairing..." : "No repairs needed" });
  if (initialCount > 0) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const errCount = Object.values(errors).reduce((s, e) => s + e.length, 0);
      onEvent("log", { message: `Repair attempt ${attempt}/3 (${errCount} errors)` });

      // Parallel repair (#17)
      const repairPromises = Object.entries(errors).map(async ([filename, errs]) => {
        const repairSys = `Fix ONLY the listed errors in the file. Do not rewrite unrelated code. Output ONLY the corrected file. No markdown fences, no explanation.
FULL SPEC: ${JSON.stringify(spec)}
ALL FILES: ${Object.keys(files).join(", ")}`;
        const repairPrompt = `FILE: ${filename}\nCONTENT:\n${files[filename]}\n\nERRORS:\n${Array.from(new Set(errs)).join("\n")}`;
        const fixed = await llmGenerate(providerUrl, model, repairSys, repairPrompt, signal, opts);
        files[filename] = stripCodeFences(fixed);
        onEvent("log", { message: `Repaired ${filename}` });
      });

      await Promise.all(repairPromises);
      errors = validateFiles(files);
      if (Object.values(errors).reduce((s, e) => s + e.length, 0) === 0) break;
    }
    const remaining = Object.values(errors).reduce((s, e) => s + e.length, 0);
    onEvent("phase", { phase: "repair", status: remaining > 0 ? "warning" : "done", message: remaining > 0 ? `${remaining} remaining` : "All fixed" });
  } else {
    onEvent("phase", { phase: "repair", status: "done", message: "Skipped" });
  }

  // Phase 5: Package
  onEvent("phase", { phase: "package", status: "active", message: "Packaging..." });

  const fileDescs = Object.keys(files).filter(f => f !== "README.md").map(f => {
    if (f === "manifest.json") return `- **manifest.json** -- Extension configuration and permissions`;
    if (f === "background.js") return `- **background.js** -- Service worker for background events`;
    if (f === "content.js") return `- **content.js** -- Script injected into matching pages`;
    if (f === "content.css") return `- **content.css** -- Styles injected into matching pages`;
    if (f === "popup.html") return `- **popup.html** -- Popup UI`;
    if (f === "popup.js") return `- **popup.js** -- Popup logic`;
    if (f === "popup.css") return `- **popup.css** -- Popup styles`;
    return `- **${f}**`;
  }).join("\n");

  const permList = (spec.permissions || []).map(p => `- \`${p}\``).join("\n") || "- None";

  files["README.md"] = `# ${spec.name}\n\n${spec.description}\n\n## Files\n${fileDescs}\n\n## Install\n1. Open Chrome and go to \`chrome://extensions\`\n2. Enable **Developer mode** (toggle in top-right)\n3. Click **Load unpacked**\n4. Select the unzipped folder\n\n## Permissions\n${permList}\n\n---\nGenerated by ExtensionForge using local Gemma 4`;

  onEvent("phase", { phase: "package", status: "done", message: "Ready to download" });

  return { spec, files, errors };
}
