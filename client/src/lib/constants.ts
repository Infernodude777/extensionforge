export const MAX_IDEA_LENGTH = 2000;
export const API_BASE = "__PORT_5000__".startsWith("__") ? "" : "__PORT_5000__";

export type Phase = "spec" | "codegen" | "validate" | "repair" | "package";
export type PhaseStatus = "waiting" | "active" | "done" | "warning" | "error";
export type View = "build" | "history" | "guide" | "benchmark";

export interface PhaseState {
  status: PhaseStatus;
  message: string;
}

export interface LogEntry {
  time: string;
  message: string;
  type: "info" | "ok" | "warn" | "err";
}

export const INITIAL_PHASES: Record<Phase, PhaseState> = {
  spec: { status: "waiting", message: "Waiting" },
  codegen: { status: "waiting", message: "Waiting" },
  validate: { status: "waiting", message: "Waiting" },
  repair: { status: "waiting", message: "Waiting" },
  package: { status: "waiting", message: "Waiting" },
};

export const PHASE_LABELS: Record<Phase, string> = {
  spec: "Spec Generation",
  codegen: "Code Generation",
  validate: "Validation",
  repair: "Repair Loop",
  package: "Packaging",
};

export const PHASE_TOOLTIPS: Record<Phase, string> = {
  spec: "Analyzes your idea and creates a structured specification with permissions, file list, and behaviors",
  codegen: "Generates each file using the spec as a blueprint, with cross-file context for consistency",
  validate: "Checks for CSP violations, mismatched brackets, missing references, and permission issues",
  repair: "Sends validation errors back to the LLM to fix, up to 3 attempts",
  package: "Adds README.md and prepares the zip download",
};

export const KEYBOARD_SHORTCUTS = {
  BUILD: "Ctrl+Enter",
  CANCEL: "Escape",
  TAB_BUILD: "1",
  TAB_HISTORY: "2",
  TAB_GUIDE: "3",
  TAB_BENCHMARK: "4",
} as const;

export function formatTime(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export function relativeTime(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diff = now - then;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

// Benchmark test prompt -- a standardized Chrome Extension code generation task
export const BENCHMARK_PROMPT = {
  system: `You are an expert Chrome Extension developer. Generate a complete, working manifest.json for a Manifest V3 Chrome Extension that adds a toolbar popup showing the current tab's title, URL, and word count. Include permissions for activeTab and scripting. Output ONLY valid JSON.`,
  user: `Generate the manifest.json file for a "Page Info" Chrome Extension that shows current tab info in a popup.`,
};

// Quality scoring rubric for benchmark output
export function scoreBenchmarkOutput(output: string): { score: number; maxScore: number; details: string[] } {
  const details: string[] = [];
  let score = 0;
  const maxScore = 10;

  // 1. Valid JSON?
  let parsed: any = null;
  try {
    // Try to extract JSON first
    let s = output.trim();
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fence) s = fence[1].trim();
    const start = s.indexOf("{");
    if (start >= 0) {
      let depth = 0, inStr = false, esc = false;
      for (let i = start; i < s.length; i++) {
        const ch = s[i];
        if (esc) { esc = false; continue; }
        if (ch === "\\") { esc = true; continue; }
        if (ch === '"') { inStr = !inStr; continue; }
        if (inStr) continue;
        if (ch === "{") depth++;
        if (ch === "}") { depth--; if (depth === 0) { s = s.slice(start, i + 1); break; } }
      }
    }
    parsed = JSON.parse(s);
    score += 2;
    details.push("Valid JSON");
  } catch {
    details.push("Invalid JSON (-2)");
    return { score, maxScore, details };
  }

  // 2. manifest_version is 3
  if (parsed.manifest_version === 3) { score += 2; details.push("MV3 correct"); }
  else details.push("Wrong manifest_version (-2)");

  // 3. Has name
  if (parsed.name && typeof parsed.name === "string") { score += 1; details.push("Has name"); }
  else details.push("Missing name (-1)");

  // 4. Has version
  if (parsed.version) { score += 1; details.push("Has version"); }
  else details.push("Missing version (-1)");

  // 5. Has action with popup
  if (parsed.action?.default_popup) { score += 1; details.push("Has popup reference"); }
  else details.push("Missing action.default_popup (-1)");

  // 6. Has permissions
  if (Array.isArray(parsed.permissions) && parsed.permissions.length > 0) { score += 1; details.push("Has permissions"); }
  else details.push("Missing permissions (-1)");

  // 7. Has description
  if (parsed.description) { score += 1; details.push("Has description"); }
  else details.push("Missing description (-1)");

  // 8. No MV2 patterns
  if (!parsed.background?.scripts && !parsed.browser_action) { score += 1; details.push("No MV2 patterns"); }
  else details.push("Contains MV2 patterns (-1)");

  return { score, maxScore, details };
}
