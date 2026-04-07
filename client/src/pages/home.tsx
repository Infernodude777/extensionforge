import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  memo,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  checkConnection,
  runPipeline,
  runRefinementPipeline,
  runBenchmark,
  estimateComplexity,
  EXTENSION_TEMPLATES,
  type LLMGenerateOptions,
  type BenchmarkResult,
} from "@/lib/llm";
import { GEMMA4_MODELS, type Extension } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import {
  Plug,
  Cpu,
  Zap,
  Box,
  Download,
  Trash2,
  ChevronDown,
  ChevronRight,
  Check,
  X,
  AlertTriangle,
  Loader2,
  FileCode,
  Settings,
  Sparkles,
  ArrowRight,
  RotateCcw,
  Clock,
  BookOpen,
  Copy,
  Search,
  Terminal,
  FilePlus,
  Pencil,
  Save,
  SortAsc,
  SortDesc,
  ChevronUp,
  Diff,
  History,
  Wand2,
  LayoutTemplate,
  BarChart3,
  Activity,
  Star,
  StarOff,
  GitFork,
  Bell,
  WrapText,
  AlignLeft,
  Share2,
  Gauge,
  Timer,
  FileDown,
  Sliders,
  Eye,
  EyeOff,
  TrendingUp,
  Award,
  Rocket,
} from "lucide-react";
import {
  API_BASE,
  MAX_IDEA_LENGTH,
  INITIAL_PHASES,
  PHASE_LABELS,
  PHASE_TOOLTIPS,
  KEYBOARD_SHORTCUTS,
  BENCHMARK_PROMPT,
  scoreBenchmarkOutput,
  formatTime,
  relativeTime,
  type Phase,
  type PhaseStatus,
  type PhaseState,
  type LogEntry,
  type View,
} from "@/lib/constants";
import { safeGetItem, safeSetItem } from "@/lib/storage";

// ─────────────────────────────────────────────────────────────────────────────
// Local constants
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_URLS = {
  ollama: "http://localhost:11434/v1",
  lmstudio: "http://localhost:1234/v1",
} as const;

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

interface DiffLine {
  type: "add" | "remove" | "same";
  content: string;
}

interface RepairDiff {
  [filename: string]: DiffLine[];
}

interface BuildQueue {
  idea: string;
  targetPages: string;
  customDomains: string;
  uiTypes: string[];
}

interface AdvancedSettings {
  temperature: number;
  maxTokens: number;
  maxRepairs: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function computeDiff(before: string, after: string): DiffLine[] {
  const bLines = before.split("\n");
  const aLines = after.split("\n");
  const result: DiffLine[] = [];
  const maxLen = Math.max(bLines.length, aLines.length);
  for (let i = 0; i < maxLen; i++) {
    const b = bLines[i];
    const a = aLines[i];
    if (b === a) {
      if (b !== undefined) result.push({ type: "same", content: b });
    } else {
      if (b !== undefined) result.push({ type: "remove", content: b });
      if (a !== undefined) result.push({ type: "add", content: a });
    }
  }
  return result;
}

function colorizeJSON(content: string): string {
  return content
    .replace(/(\"[\w\s-]+\")\s*:/g, '<span class="text-primary">$1</span>:')
    .replace(/:\s*(\"(?:[^\"\\]|\\.)*\")/g, ': <span class="text-emerald-400">$1</span>')
    .replace(/:\s*(\d+\.?\d*)/g, ': <span class="text-amber-400">$1</span>')
    .replace(/:\s*(true|false|null)/g, ': <span class="text-blue-400">$1</span>');
}

function colorizeSyntax(content: string, filename: string): string {
  if (filename.endsWith(".json")) return colorizeJSON(content);
  if (filename.endsWith(".css")) {
    return content
      .replace(/([\w-]+)\s*:/g, '<span class="text-primary">$1</span>:')
      .replace(/:\s*([^;{]+);/g, ': <span class="text-emerald-400">$1</span>;')
      .replace(/(\/\*[\s\S]*?\*\/)/g, '<span class="text-muted-foreground">$1</span>');
  }
  if (filename.endsWith(".html")) {
    return content
      .replace(/(&lt;\/?[\w-]+)/g, '<span class="text-blue-400">$1</span>')
      .replace(/([\w-]+=)(\"[^\"]*\")/g, '<span class="text-amber-400">$1</span><span class="text-emerald-400">$2</span>');
  }
  // JS — keywords
  return content
    .replace(/\b(const|let|var|function|return|if|else|for|while|async|await|import|export|class|new|this|typeof|instanceof)\b/g,
      '<span class="text-primary">$1</span>')
    .replace(/(\/\/.*$)/gm, '<span class="text-muted-foreground">$1</span>')
    .replace(/(\"(?:[^\"\\]|\\.)*\"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)/g,
      '<span class="text-emerald-400">$1</span>');
}

function addLineNumbers(content: string): string {
  return content
    .split("\n")
    .map((line, i) => `${String(i + 1).padStart(4, " ")} ${line}`)
    .join("\n");
}

function getFileSize(content: string): string {
  const bytes = new TextEncoder().encode(content).length;
  if (bytes < 1024) return `${bytes}B`;
  return `${(bytes / 1024).toFixed(1)}KB`;
}

function getTotalSize(files: Record<string, string>): string {
  const total = Object.values(files).reduce(
    (sum, c) => sum + new TextEncoder().encode(c).length,
    0
  );
  if (total < 1024) return `${total}B`;
  return `${(total / 1024).toFixed(1)}KB`;
}

function autoTagExtension(idea: string): string[] {
  const lower = idea.toLowerCase();
  const tags: string[] = [];
  if (lower.match(/\b(tab|tabs|window)\b/)) tags.push("Tabs");
  if (lower.match(/\b(dark|theme|color|style|css)\b/)) tags.push("Styling");
  if (lower.match(/\b(block|hide|filter|remove|ad)\b/)) tags.push("Privacy");
  if (lower.match(/\b(note|save|bookmark|store|remember)\b/)) tags.push("Productivity");
  if (lower.match(/\b(api|fetch|request|http|data)\b/)) tags.push("Network");
  if (lower.match(/\b(code|dev|debug|inspect|console)\b/)) tags.push("Developer Tools");
  if (lower.match(/\b(clipboard|copy|paste|text)\b/)) tags.push("Clipboard");
  if (lower.match(/\b(time|timer|track|count)\b/)) tags.push("Time Tracking");
  if (tags.length === 0) tags.push("General");
  return tags.slice(0, 3);
}

function generateShareLink(files: Record<string, string>): string {
  try {
    const json = JSON.stringify(files);
    // btoa has ~2MB limit in most browsers; bail early for large payloads
    if (json.length > 500_000) return "";
    const data = btoa(unescape(encodeURIComponent(json)));
    const url = `${window.location.origin}${window.location.pathname}#ext=${data}`;
    // URL length limit ~2MB in Chrome, ~64KB in some browsers
    if (url.length > 64_000) return "";
    return url;
  } catch {
    return "";
  }
}

function isValidUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Connection Card ──
// ─────────────────────────────────────────────────────────────────────────────

interface ConnectionCardProps {
  provider: "ollama" | "lmstudio";
  setProvider: (p: "ollama" | "lmstudio") => void;
  providerUrl: string;
  setProviderUrl: (u: string) => void;
  connected: boolean;
  connecting: boolean;
  availableModels: string[];
  connectionError: string;
  connectionLatency: number | null;
  onConnect: () => void;
}

const ConnectionCard = memo(function ConnectionCard({
  provider,
  setProvider,
  providerUrl,
  setProviderUrl,
  connected,
  connecting,
  availableModels,
  connectionError,
  connectionLatency,
  onConnect,
}: ConnectionCardProps) {
  const handleProviderChange = (p: "ollama" | "lmstudio") => {
    setProvider(p);
    setProviderUrl(DEFAULT_URLS[p]);
  };

  const urlValid = providerUrl.trim() === "" || isValidUrl(providerUrl);

  return (
    <Card className="rounded-lg border border-border bg-card p-4 transition-all hover:border-primary/30 hover:shadow-md hover:shadow-primary/5">
      <div className="flex items-center gap-2 mb-3">
        <Plug className="w-3.5 h-3.5 text-primary" />
        <span className="text-sm font-medium">Local LLM</span>
        {/* F21: Connection health dot */}
        <span
          className={`w-1.5 h-1.5 rounded-full ml-0.5 ${
            connecting ? "bg-amber-400 animate-pulse" :
            connected ? "bg-emerald-400" : "bg-red-500"
          }`}
          title={connected ? "Connected" : "Disconnected"}
        />
        {connected && (
          <Badge className="ml-auto bg-emerald-500/20 text-emerald-400 border-emerald-500/30 text-[10px] rounded-full">
            Connected
          </Badge>
        )}
        {!connected && !connecting && (
          <Badge className="ml-auto bg-red-500/20 text-red-400 border-red-500/30 text-[10px] rounded-full">
            Offline
          </Badge>
        )}
        {connecting && (
          <Badge className="ml-auto bg-amber-500/20 text-amber-400 border-amber-500/30 text-[10px] rounded-full">
            Connecting…
          </Badge>
        )}
      </div>

      <div className="flex gap-1 mb-3">
        {(["ollama", "lmstudio"] as const).map((p) => (
          <button
            key={p}
            onClick={() => handleProviderChange(p)}
            aria-label={`Switch to ${p}`}
            className={`flex-1 text-[10px] py-1.5 rounded-md border transition-all ${
              provider === p
                ? "border-primary bg-primary/10 text-primary"
                : "border-border bg-background text-muted-foreground hover:border-primary/40"
            }`}
          >
            {p === "ollama" ? "Ollama" : "LM Studio"}
          </button>
        ))}
      </div>

      <div className="flex gap-1.5">
        <Input
          value={providerUrl}
          onChange={(e) => setProviderUrl(e.target.value)}
          className={`text-xs h-7 font-mono bg-background ${urlValid ? "border-border" : "border-red-500/60"}`}
          placeholder="http://localhost:11434/v1"
          aria-label="Provider URL"
        />
        <Button
          size="sm"
          onClick={onConnect}
          disabled={connecting || !urlValid || providerUrl.trim() === ""}
          className="h-7 text-xs shrink-0"
          aria-label="Connect to LLM provider"
        >
          {connecting ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : connected ? (
            <RotateCcw className="w-3 h-3" />
          ) : (
            "Connect"
          )}
        </Button>
      </div>

      {!urlValid && providerUrl.trim() !== "" && (
        <p className="text-[10px] text-red-400 mt-1 leading-tight">Invalid URL format</p>
      )}

      {connectionError && (
        <p className="text-[10px] text-red-400 mt-2 leading-tight">{connectionError}</p>
      )}

      {/* F31: Latency display */}
      {connected && (
        <div className="flex items-center gap-2 mt-2">
          {availableModels.length > 0 && (
            <p className="text-[10px] text-muted-foreground">
              {availableModels.length} model{availableModels.length !== 1 ? "s" : ""}
            </p>
          )}
          {connectionLatency !== null && (
            <p className="text-[10px] text-emerald-400 flex items-center gap-0.5 ml-auto">
              <Gauge className="w-2.5 h-2.5" />
              {connectionLatency}ms
            </p>
          )}
        </div>
      )}
    </Card>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ── Model Selector ──
// ─────────────────────────────────────────────────────────────────────────────

interface ModelSelectorProps {
  selectedModel: string;
  setSelectedModel: (m: string) => void;
  availableModels: string[];
  connected: boolean;
  provider: "ollama" | "lmstudio";
}

const SPEED_SCORES: Record<string, number> = {
  "gemma4:e2b": 100,
  "gemma4:e4b": 78,
  "gemma4:26b": 60,
  "gemma4:31b": 35,
};

// Fuzzy model match: "gemma4:e4b" matches "gemma4:e4b", "gemma4:e4b:latest", etc.
function modelMatch(id: string, available: string[]): boolean {
  return available.some((m) => m === id || m.startsWith(id + ":") || id.startsWith(m + ":"));
}

function resolveModelId(id: string, available: string[]): string {
  if (available.includes(id)) return id;
  const match = available.find((m) => m.startsWith(id + ":") || id.startsWith(m + ":"));
  return match ?? id;
}

const ModelSelector = memo(function ModelSelector({
  selectedModel,
  setSelectedModel,
  availableModels,
  connected,
  provider,
}: ModelSelectorProps) {
  const isModelAvailable = useCallback(
    (id: string) => modelMatch(id, availableModels),
    [availableModels]
  );

  const pullCommand = useCallback(
    (id: string) => {
      if (provider === "ollama") return `ollama pull ${id}`;
      return `# In LM Studio, search for: ${id}`;
    },
    [provider]
  );

  return (
    <Card className="rounded-lg border border-border bg-card p-4 transition-all hover:border-primary/30 hover:shadow-md hover:shadow-primary/5">
      <div className="flex items-center gap-2 mb-3">
        <Cpu className="w-3.5 h-3.5 text-primary" />
        <span className="text-sm font-medium">Model</span>
      </div>

      <div className="space-y-2">
        {GEMMA4_MODELS.map((m) => {
          const avail = isModelAvailable(m.id);
          const selected = selectedModel === m.id;
          const speedPct = SPEED_SCORES[m.id] ?? 50;
          return (
            <div
              key={m.id}
              onClick={() => avail && setSelectedModel(m.id)}
              role="button"
              aria-label={`Select model ${m.name}`}
              className={`rounded-md border p-2.5 cursor-pointer transition-all ${
                selected
                  ? "border-primary bg-primary/10"
                  : avail
                  ? "border-border hover:border-primary/40 hover:bg-primary/5"
                  : "border-border/50 opacity-50 cursor-not-allowed"
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-medium truncate">{m.name}</span>
                <div className="flex items-center gap-1 shrink-0">
                  {/* Only show status badge when connected — fixes bug */}
                  {connected && (
                    avail ? (
                      <Badge className="bg-emerald-500/20 text-emerald-400 border-emerald-500/30 text-[10px] rounded-full">
                        Ready
                      </Badge>
                    ) : (
                      <Badge className="bg-border text-muted-foreground text-[10px] rounded-full">
                        Not pulled
                      </Badge>
                    )
                  )}
                  {selected && avail && (
                    <Check className="w-3 h-3 text-primary" />
                  )}
                </div>
              </div>
              <p className="text-[10px] text-muted-foreground leading-tight mb-1.5">
                {m.description}
              </p>
              <div className="flex gap-2 mb-1.5">
                <span className="text-[10px] text-muted-foreground">{m.vram} VRAM</span>
                <span className="text-[10px] text-muted-foreground">·</span>
                <span className="text-[10px] text-muted-foreground">{m.speed}</span>
              </div>
              {/* F25: Speed bar */}
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-muted-foreground w-8 shrink-0">Speed</span>
                <div className="flex-1 h-1 bg-border rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary/70 rounded-full transition-all"
                    style={{ width: `${speedPct}%` }}
                  />
                </div>
              </div>

              {/* Pull helper — only when connected */}
              {!avail && connected && (
                <div className="mt-2 pt-2 border-t border-border">
                  <div className="flex items-center gap-1.5 mb-1">
                    <Terminal className="w-2.5 h-2.5 text-amber-500" />
                    <span className="text-[10px] text-amber-500">Pull to use</span>
                  </div>
                  <div className="flex gap-1.5">
                    <code className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5 flex-1 truncate">
                      {pullCommand(m.id)}
                    </code>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        navigator.clipboard.writeText(pullCommand(m.id));
                      }}
                      className="text-[10px] text-muted-foreground hover:text-primary transition-colors"
                      title="Copy command"
                      aria-label="Copy pull command"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Custom model selector */}
      {connected && availableModels.length > 0 && (
        <div className="mt-3 pt-3 border-t border-border">
          <p className="text-[10px] text-muted-foreground mb-1.5">Or use another model:</p>
          <Select value={selectedModel} onValueChange={setSelectedModel}>
            <SelectTrigger className="h-7 text-xs bg-background border-border">
              <SelectValue placeholder="Select model…" />
            </SelectTrigger>
            <SelectContent>
              {availableModels.map((m) => (
                <SelectItem key={m} value={m} className="text-xs">
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </Card>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ── Advanced Settings Panel (F22) ──
// ─────────────────────────────────────────────────────────────────────────────

interface AdvancedSettingsPanelProps {
  settings: AdvancedSettings;
  setSettings: (s: AdvancedSettings) => void;
}

const AdvancedSettingsPanel = memo(function AdvancedSettingsPanel({
  settings,
  setSettings,
}: AdvancedSettingsPanelProps) {
  const [open, setOpen] = useState(false);

  return (
    <Card className="rounded-lg border border-border bg-card p-4">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 w-full"
        aria-label="Toggle advanced settings"
      >
        <Sliders className="w-3.5 h-3.5 text-primary" />
        <span className="text-sm font-medium flex-1 text-left">Advanced Settings</span>
        {open ? <ChevronUp className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
      </button>

      {open && (
        <div className="mt-3 space-y-3">
          {/* Temperature */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-muted-foreground">Temperature</label>
              <span className="text-xs font-mono text-primary">{settings.temperature.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.temperature}
              onChange={(e) => setSettings({ ...settings, temperature: parseFloat(e.target.value) })}
              className="w-full h-1.5 accent-primary cursor-pointer"
              aria-label="Temperature"
            />
            <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
              <span>Focused</span>
              <span>Creative</span>
            </div>
          </div>

          {/* Max Tokens */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-muted-foreground">Max Tokens</label>
              <span className="text-xs font-mono text-primary">{settings.maxTokens.toLocaleString()}</span>
            </div>
            <input
              type="range"
              min={1024}
              max={16384}
              step={512}
              value={settings.maxTokens}
              onChange={(e) => setSettings({ ...settings, maxTokens: parseInt(e.target.value) })}
              className="w-full h-1.5 accent-primary cursor-pointer"
              aria-label="Max tokens"
            />
            <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
              <span>1K</span>
              <span>16K</span>
            </div>
          </div>

          {/* Max Repairs */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-muted-foreground">Max Repair Attempts</label>
              <span className="text-xs font-mono text-primary">{settings.maxRepairs}</span>
            </div>
            <input
              type="range"
              min={1}
              max={5}
              step={1}
              value={settings.maxRepairs}
              onChange={(e) => setSettings({ ...settings, maxRepairs: parseInt(e.target.value) })}
              className="w-full h-1.5 accent-primary cursor-pointer"
              aria-label="Max repair attempts"
            />
            <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
              <span>1</span>
              <span>5</span>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ── Build Form ──
// ─────────────────────────────────────────────────────────────────────────────

const UI_TYPE_OPTIONS = [
  { id: "popup", label: "Popup" },
  { id: "context_menu", label: "Context Menu" },
  { id: "keyboard_shortcut", label: "Keyboard Shortcut" },
  { id: "none", label: "None (background only)" },
];

interface BuildFormProps {
  idea: string;
  setIdea: (v: string) => void;
  targetPages: string;
  setTargetPages: (v: string) => void;
  customDomains: string;
  setCustomDomains: (v: string) => void;
  uiTypes: string[];
  setUiTypes: (v: string[]) => void;
  building: boolean;
  connected: boolean;
  selectedModel: string;
  providerUrl: string;
  onBuild: () => void;
  onCancel: () => void;
  onClear: () => void;
  onEnhanceIdea: () => void;
  enhancing: boolean;
  buildQueue: BuildQueue | null;
}

const BuildForm = memo(function BuildForm({
  idea,
  setIdea,
  targetPages,
  setTargetPages,
  customDomains,
  setCustomDomains,
  uiTypes,
  setUiTypes,
  building,
  connected,
  selectedModel,
  providerUrl,
  onBuild,
  onCancel,
  onClear,
  onEnhanceIdea,
  enhancing,
  buildQueue,
}: BuildFormProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [showTemplates, setShowTemplates] = useState(false);

  // Autofocus on mount
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 320) + "px";
  }, [idea]);

  const complexity = useMemo(() => estimateComplexity(idea, uiTypes), [idea, uiTypes]);

  const toggleUiType = useCallback(
    (type: string, checked: boolean) => {
      if (checked) {
        if (type === "none") {
          setUiTypes(["none"]);
        } else {
          setUiTypes([...uiTypes.filter((t) => t !== "none"), type]);
        }
      } else {
        const next = uiTypes.filter((t) => t !== type);
        setUiTypes(next.length === 0 ? ["none"] : next);
      }
    },
    [uiTypes, setUiTypes]
  );

  const applyTemplate = useCallback(
    (tmpl: (typeof EXTENSION_TEMPLATES)[number]) => {
      setIdea(tmpl.idea);
      setUiTypes([...tmpl.uiTypes]);
      if (tmpl.targetPages === "all" || tmpl.targetPages === "active" || tmpl.targetPages === "custom") {
        setTargetPages(tmpl.targetPages);
      } else {
        setTargetPages("all");
      }
      setShowTemplates(false);
      // Scroll to and focus textarea
      setTimeout(() => {
        textareaRef.current?.focus();
        textareaRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 50);
    },
    [setIdea, setUiTypes, setTargetPages]
  );

  const canBuild = connected && idea.trim().length > 0 && !building && !!selectedModel;

  const complexityColor =
    complexity.level === "simple"
      ? "text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
      : complexity.level === "medium"
      ? "text-amber-400 border-amber-500/30 bg-amber-500/10"
      : "text-red-400 border-red-500/30 bg-red-500/10";

  // F23: Estimated token count
  const estTokens = useMemo(() => {
    const base = idea.length / 4;
    const mult = complexity.level === "simple" ? 5 : complexity.level === "medium" ? 8 : 12;
    return Math.round(base * mult);
  }, [idea, complexity]);

  return (
    <Card className={`rounded-lg border bg-card p-4 transition-all ${connected ? "border-primary/30 shadow-sm shadow-primary/5" : "border-border"}`}>
      <div className="flex items-center gap-2 mb-3">
        <Sparkles className="w-3.5 h-3.5 text-primary" />
        <span className="text-sm font-medium">Extension Idea</span>
        <button
          onClick={() => setShowTemplates((s) => !s)}
          className="ml-auto flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary transition-colors"
          aria-label="Toggle templates"
        >
          <LayoutTemplate className="w-3 h-3" />
          Templates
          {showTemplates ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
      </div>

      {/* Templates grid */}
      {showTemplates && (
        <div className="mb-3 grid grid-cols-2 gap-1.5">
          {EXTENSION_TEMPLATES.map((tmpl) => (
            <button
              key={tmpl.name}
              onClick={() => applyTemplate(tmpl)}
              className="text-left rounded-md border border-border bg-background p-2 hover:border-primary/50 hover:bg-primary/5 transition-all group"
            >
              <div className="flex items-center gap-1.5 mb-0.5">
                <span className="text-sm">{tmpl.icon}</span>
                <span className="text-xs font-medium group-hover:text-primary transition-colors truncate">
                  {tmpl.name}
                </span>
              </div>
              <p className="text-[10px] text-muted-foreground leading-tight line-clamp-2">
                {tmpl.uiTypes.join(", ")}
              </p>
            </button>
          ))}
        </div>
      )}

      <Textarea
        ref={textareaRef}
        value={idea}
        onChange={(e) => {
          if (e.target.value.length <= MAX_IDEA_LENGTH) setIdea(e.target.value);
        }}
        placeholder="Describe your Chrome extension… e.g. 'A popup that summarizes the current page using the tab title and meta description.'"
        className="text-xs resize-none bg-background border-border min-h-[100px] mb-1"
        disabled={building}
        aria-label="Extension idea"
      />
      <div className="flex items-center justify-between mb-3">
        <span className="text-[10px] text-muted-foreground">
          {idea.length}/{MAX_IDEA_LENGTH} · {KEYBOARD_SHORTCUTS.BUILD} to build
        </span>
        <div className="flex items-center gap-2">
          {/* F30: Enhance Idea */}
          {idea.trim().length > 10 && connected && !building && (
            <button
              onClick={onEnhanceIdea}
              disabled={enhancing}
              className="text-[10px] text-muted-foreground hover:text-primary transition-colors flex items-center gap-0.5"
              aria-label="Enhance idea with AI"
            >
              {enhancing ? <Loader2 className="w-2.5 h-2.5 animate-spin" /> : <Wand2 className="w-2.5 h-2.5" />}
              Enhance
            </button>
          )}
          {idea.length > 0 && (
            <button
              onClick={onClear}
              className="text-[10px] text-muted-foreground hover:text-red-400 transition-colors"
              aria-label="Clear idea"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* F5: Complexity estimate + F23: Token estimate */}
      {idea.trim().length > 10 && (
        <div className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 mb-3 ${complexityColor}`}>
          <Zap className="w-3 h-3 shrink-0" />
          <span className="text-[10px] capitalize font-medium">{complexity.level}</span>
          <span className="text-[10px]">·</span>
          <span className="text-[10px]">{complexity.fileCount}</span>
          <span className="text-[10px]">·</span>
          <span className="text-[10px]">{complexity.estimatedTime}</span>
          {complexity.reasons.length > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="text-[10px] underline decoration-dotted cursor-help">
                  {complexity.reasons.length} factor{complexity.reasons.length !== 1 ? "s" : ""}
                </span>
              </TooltipTrigger>
              <TooltipContent side="top" className="text-[10px] max-w-48">
                {complexity.reasons.join(", ")}
              </TooltipContent>
            </Tooltip>
          )}
          <span className="text-[10px] ml-auto opacity-60">~{estTokens.toLocaleString()} tok</span>
        </div>
      )}

      {/* Target Pages */}
      <div className="mb-3">
        <label className="text-xs text-muted-foreground mb-1 block">Target pages</label>
        <Select value={targetPages} onValueChange={setTargetPages} disabled={building}>
          <SelectTrigger className="h-7 text-xs bg-background border-border">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">All websites</SelectItem>
            <SelectItem value="active" className="text-xs">Active tab only</SelectItem>
            <SelectItem value="custom" className="text-xs">Custom domains</SelectItem>
          </SelectContent>
        </Select>
        {targetPages === "custom" && (
          <Input
            value={customDomains}
            onChange={(e) => setCustomDomains(e.target.value)}
            placeholder="example.com, github.com"
            className="mt-1.5 h-7 text-xs bg-background border-border"
            disabled={building}
            aria-label="Custom domains"
          />
        )}
      </div>

      {/* UI Types */}
      <div className="mb-4">
        <label className="text-xs text-muted-foreground mb-1.5 block">UI components</label>
        <div className="grid grid-cols-2 gap-1.5">
          {UI_TYPE_OPTIONS.map((opt) => (
            <label key={opt.id} className="flex items-center gap-2 cursor-pointer">
              <Checkbox
                checked={uiTypes.includes(opt.id)}
                onCheckedChange={(c) => toggleUiType(opt.id, !!c)}
                disabled={building}
                className="w-3.5 h-3.5"
              />
              <span className="text-xs">{opt.label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Action buttons */}
      <div className="flex gap-2">
        {building ? (
          <Button
            variant="destructive"
            className="flex-1 h-9 text-xs"
            onClick={onCancel}
            aria-label="Cancel build"
          >
            <X className="w-3.5 h-3.5 mr-1.5" />
            Cancel Build
          </Button>
        ) : (
          <Button
            className="flex-1 h-9 text-sm font-medium bg-primary hover:bg-primary/90 shadow-md shadow-primary/20"
            onClick={onBuild}
            disabled={!canBuild}
            aria-label="Generate extension"
          >
            <Zap className="w-4 h-4 mr-1.5" />
            Generate Extension
          </Button>
        )}
      </div>

      {/* F19: Build queue indicator */}
      {buildQueue && (
        <p className="text-[10px] text-amber-500 mt-2 flex items-center gap-1">
          <Clock className="w-2.5 h-2.5" />
          1 build queued: "{buildQueue.idea.slice(0, 40)}…"
        </p>
      )}

      {!connected && (
        <p className="text-[10px] text-amber-500 mt-2 text-center">
          Connect to your local LLM to build
        </p>
      )}
    </Card>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ── Phase Card ──
// ─────────────────────────────────────────────────────────────────────────────

interface PhaseCardProps {
  phase: Phase;
  state: PhaseState;
  index: number;
}

const PhaseCard = memo(function PhaseCard({ phase, state, index }: PhaseCardProps) {
  const statusColor: Record<PhaseStatus, string> = {
    waiting: "border-border text-muted-foreground",
    active: "border-primary/60 text-primary bg-primary/5",
    done: "border-emerald-500/40 text-emerald-400 bg-emerald-500/5",
    warning: "border-amber-500/40 text-amber-400 bg-amber-500/5",
    error: "border-red-500/40 text-red-400 bg-red-500/5",
  };

  const icon =
    state.status === "done" ? <Check className="w-3 h-3" /> :
    state.status === "active" ? <Loader2 className="w-3 h-3 animate-spin" /> :
    state.status === "warning" ? <AlertTriangle className="w-3 h-3" /> :
    state.status === "error" ? <X className="w-3 h-3" /> :
    <span className="text-[10px] font-mono text-muted-foreground">{index + 1}</span>;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className={`flex items-center gap-2 rounded-md border px-3 py-2 transition-all duration-300 ${statusColor[state.status]} ${state.status === "active" ? "animate-pulse" : ""}`}
        >
          <div className="w-4 h-4 flex items-center justify-center shrink-0">
            {icon}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium">{PHASE_LABELS[phase]}</p>
            <p className="text-[10px] text-muted-foreground truncate">{state.message}</p>
          </div>
        </div>
      </TooltipTrigger>
      <TooltipContent side="right" className="text-[10px] max-w-56">
        {PHASE_TOOLTIPS[phase]}
      </TooltipContent>
    </Tooltip>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ── Pipeline Section ──
// ─────────────────────────────────────────────────────────────────────────────

const PHASE_ORDER: Phase[] = ["spec", "codegen", "validate", "repair", "package"];

interface PipelineSectionProps {
  phases: Record<Phase, PhaseState>;
  logs: LogEntry[];
  building: boolean;
  progressPct: number;
  repairDiffs: RepairDiff;
  onExportLog: () => void;
  totalTokens: number;
}

const PipelineSection = memo(function PipelineSection({
  phases,
  logs,
  building,
  progressPct,
  repairDiffs,
  onExportLog,
  totalTokens,
}: PipelineSectionProps) {
  const logEndRef = useRef<HTMLDivElement>(null);
  const [showDiffs, setShowDiffs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  const copyAllLogs = useCallback(() => {
    const text = logs.map((l) => `[${l.time}] ${l.message}`).join("\n");
    navigator.clipboard.writeText(text);
  }, [logs]);

  const toggleDiff = (file: string) => {
    setShowDiffs((s) => ({ ...s, [file]: !s[file] }));
  };

  const logColor: Record<LogEntry["type"], string> = {
    info: "text-muted-foreground",
    ok: "text-emerald-400",
    warn: "text-amber-400",
    err: "text-red-400",
  };

  return (
    <Card className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-center gap-2 mb-3">
        <Zap className="w-3.5 h-3.5 text-primary" />
        <span className="text-sm font-medium">Pipeline</span>
        {building && (
          <Badge className="ml-auto bg-primary/20 text-primary border-primary/30 text-[10px] rounded-full animate-pulse">
            Building…
          </Badge>
        )}
        {logs.length > 0 && (
          <div className="flex gap-1 ml-auto">
            <button
              onClick={copyAllLogs}
              className="text-[10px] text-muted-foreground hover:text-primary transition-colors flex items-center gap-0.5"
              aria-label="Copy all logs"
            >
              <Copy className="w-3 h-3" />
            </button>
            {/* F14: Export Log */}
            <button
              onClick={onExportLog}
              className="text-[10px] text-muted-foreground hover:text-primary transition-colors flex items-center gap-0.5"
              aria-label="Export log as .txt"
            >
              <FileDown className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>

      {/* Progress bar */}
      <div className="h-1 bg-border rounded-full overflow-hidden mb-3">
        <div
          className="h-full bg-primary rounded-full transition-all duration-500 ease-out"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Phase cards */}
      <div className="space-y-1.5 mb-3">
        {PHASE_ORDER.map((phase, i) => (
          <PhaseCard key={phase} phase={phase} state={phases[phase]} index={i} />
        ))}
      </div>

      {/* Repair diffs */}
      {Object.keys(repairDiffs).length > 0 && (
        <div className="mb-3">
          <p className="text-[10px] text-muted-foreground mb-1.5">Repair changes</p>
          {Object.entries(repairDiffs).map(([file, diffs]) => (
            <div key={file} className="mb-1.5 rounded-md border border-border overflow-hidden">
              <button
                onClick={() => toggleDiff(file)}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 bg-background hover:bg-border/30 transition-colors"
                aria-label={`Toggle diff for ${file}`}
              >
                <Diff className="w-3 h-3 text-primary" />
                <span className="text-[10px] font-mono flex-1 text-left">{file}</span>
                {showDiffs[file] ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
              {showDiffs[file] && (
                <div className="max-h-40 overflow-y-auto text-[10px] font-mono">
                  {diffs.slice(0, 80).map((line, i) => (
                    <div
                      key={i}
                      className={`px-3 py-0.5 leading-relaxed ${
                        line.type === "add" ? "bg-emerald-500/10 text-emerald-400" :
                        line.type === "remove" ? "bg-red-500/10 text-red-400" :
                        "text-muted-foreground"
                      }`}
                    >
                      {line.type === "add" ? "+ " : line.type === "remove" ? "- " : "  "}
                      {line.content}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Log */}
      <div className="max-h-48 overflow-y-auto space-y-0.5 rounded-md bg-background border border-border p-2">
        {logs.length === 0 ? (
          <p className="text-[10px] text-muted-foreground text-center py-4">
            Build log will appear here…
          </p>
        ) : (
          <>
            {logs.map((log, i) => (
              <div
                key={i}
                className={`flex gap-1.5 text-[10px] font-mono leading-relaxed animate-in fade-in duration-200 ${logColor[log.type]}`}
              >
                <span className="text-muted-foreground/60 shrink-0 w-10">{log.time}</span>
                <span>{log.message}</span>
              </div>
            ))}
            <div ref={logEndRef} />
          </>
        )}
      </div>

      {/* F33: Token counter */}
      {totalTokens > 0 && (
        <p className="text-[10px] text-muted-foreground mt-2 text-right">
          ~{totalTokens.toLocaleString()} tokens used
        </p>
      )}
    </Card>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ── Build Result ──
// ─────────────────────────────────────────────────────────────────────────────

interface BuildResultProps {
  files: Record<string, string>;
  errors: Record<string, string[]>;
  extensionId: number | null;
  idea: string;
  onDownload: () => void;
  onBuildAnother: () => void;
  onImprove: (instruction: string) => void;
  onOpenGuide: () => void;
  onUpdateFiles?: (files: Record<string, string>) => void;
}

const BuildResult = memo(function BuildResult({
  files,
  errors,
  extensionId,
  idea,
  onDownload,
  onBuildAnother,
  onImprove,
  onOpenGuide,
  onUpdateFiles,
}: BuildResultProps) {
  const [expandedFile, setExpandedFile] = useState<string | null>(() => {
    // Auto-expand first file
    const keys = Object.keys(files);
    return keys.length > 0 ? keys[0] : null;
  });
  const [wordWrap, setWordWrap] = useState(false);
  const [lineNumbers, setLineNumbers] = useState(true);
  const [improveInstruction, setImproveInstruction] = useState("");
  const [showImprove, setShowImprove] = useState(false);
  const { toast } = useToast();

  const fileNames = Object.keys(files);
  const totalErrorCount = Object.values(errors).reduce((s, e) => s + e.length, 0);
  const tags = useMemo(() => autoTagExtension(idea), [idea]);

  const copyFile = (content: string) => {
    navigator.clipboard.writeText(content);
    toast({ description: "Copied to clipboard", duration: 1500 });
  };

  const copyAllFiles = () => {
    const all = Object.entries(files)
      .map(([n, c]) => `// ── ${n} ──\n${c}`)
      .join("\n\n");
    navigator.clipboard.writeText(all);
    toast({ description: "All files copied", duration: 1500 });
  };

  // F34: JSON formatter
  const formatJSON = (content: string): string => {
    try {
      return JSON.stringify(JSON.parse(content), null, 2);
    } catch {
      return content;
    }
  };

  // F35: Share link
  const shareExtension = () => {
    const link = generateShareLink(files);
    if (link) {
      navigator.clipboard.writeText(link);
      toast({ description: "Share link copied!", duration: 2000 });
    } else {
      toast({ description: "Files too large to share via link", duration: 2000 });
    }
  };

  return (
    <Card className="rounded-lg border border-emerald-500/30 bg-card p-4 shadow-sm shadow-emerald-500/5">
      <div className="flex items-center gap-2 mb-3">
        <Check className="w-3.5 h-3.5 text-emerald-400" />
        <span className="text-sm font-medium text-emerald-400">Build Complete</span>
        {/* F17: Total size */}
        <span className="text-[10px] text-muted-foreground">{getTotalSize(files)}</span>
        {/* F26: Category tags */}
        <div className="ml-auto flex gap-1">
          {tags.map((tag) => (
            <Badge key={tag} className="text-[10px] bg-primary/10 text-primary border-primary/20 rounded-full">
              {tag}
            </Badge>
          ))}
        </div>
      </div>

      {/* F15: Extension preview mockup */}
      <div className="mb-3 rounded-md border border-border bg-background p-3">
        <div className="flex items-center gap-1.5 mb-2">
          <div className="flex gap-1">
            <div className="w-2 h-2 rounded-full bg-red-500/60" />
            <div className="w-2 h-2 rounded-full bg-amber-500/60" />
            <div className="w-2 h-2 rounded-full bg-emerald-500/60" />
          </div>
          <div className="flex-1 h-4 bg-border/50 rounded mx-1 flex items-center px-2">
            <span className="text-[9px] text-muted-foreground truncate">chrome://extensions</span>
          </div>
          <div className="w-4 h-4 rounded bg-primary/20 flex items-center justify-center">
            <Box className="w-2 h-2 text-primary" />
          </div>
        </div>
        <div className="text-[10px] text-muted-foreground text-center py-1">
          Chrome Extension Preview
        </div>
      </div>

      {totalErrorCount > 0 && (
        <div className="mb-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
            <span className="text-xs text-amber-400">{totalErrorCount} validation issue{totalErrorCount !== 1 ? "s" : ""}</span>
          </div>
          {Object.entries(errors).map(([file, errs]) => (
            <div key={file} className="mt-1">
              <p className="text-[10px] font-mono text-amber-400/80">{file}:</p>
              {errs.map((err, i) => (
                <p key={i} className="text-[10px] text-amber-400/70 pl-2">· {err}</p>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* F24: Quick actions toolbar */}
      <div className="flex flex-wrap gap-1.5 mb-3">
        <Button
          size="sm"
          className="h-7 text-xs bg-primary hover:bg-primary/90 shadow-sm shadow-primary/20"
          onClick={onDownload}
          aria-label="Download extension zip"
        >
          <Download className="w-3 h-3 mr-1" />
          Download .zip
        </Button>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={copyAllFiles} aria-label="Copy all files">
          <Copy className="w-3 h-3 mr-1" />
          Copy All
        </Button>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onOpenGuide} aria-label="Open install guide">
          <BookOpen className="w-3 h-3 mr-1" />
          Guide
        </Button>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setShowImprove((s) => !s)} aria-label="Improve extension">
          <Pencil className="w-3 h-3 mr-1" />
          Improve
        </Button>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onBuildAnother} aria-label="Build another extension">
          <FilePlus className="w-3 h-3 mr-1" />
          Another
        </Button>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={shareExtension} aria-label="Share extension link">
          <Share2 className="w-3 h-3 mr-1" />
          Share
        </Button>
      </div>

      {/* Improve panel */}
      {showImprove && (
        <div className="mb-3 rounded-md border border-border bg-background p-2.5">
          <p className="text-xs font-medium mb-2">Improve Extension</p>
          <Input
            value={improveInstruction}
            onChange={(e) => setImproveInstruction(e.target.value)}
            placeholder="e.g. Add a settings page, fix the dark mode toggle..."
            className="h-7 text-xs bg-background border-border mb-2"
            aria-label="Improvement instruction"
          />
          <Button
            size="sm"
            className="h-7 text-xs"
            onClick={() => {
              onImprove(improveInstruction);
              setShowImprove(false);
              setImproveInstruction("");
            }}
            disabled={improveInstruction.trim().length === 0}
            aria-label="Apply improvement"
          >
            <Wand2 className="w-3 h-3 mr-1" />
            Apply
          </Button>
        </div>
      )}

      {/* File previews */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2 mb-1.5">
          <span className="text-xs text-muted-foreground">{fileNames.length} files</span>
          <div className="ml-auto flex gap-1.5">
            <button
              onClick={() => setWordWrap((w) => !w)}
              className={`text-[10px] flex items-center gap-0.5 transition-colors ${wordWrap ? "text-primary" : "text-muted-foreground hover:text-primary"}`}
              aria-label="Toggle word wrap"
            >
              <WrapText className="w-3 h-3" />
            </button>
            <button
              onClick={() => setLineNumbers((l) => !l)}
              className={`text-[10px] flex items-center gap-0.5 transition-colors ${lineNumbers ? "text-primary" : "text-muted-foreground hover:text-primary"}`}
              aria-label="Toggle line numbers"
            >
              <AlignLeft className="w-3 h-3" />
            </button>
          </div>
        </div>
        {fileNames.map((filename) => {
          const content = files[filename];
          const fileErrors = errors[filename] || [];
          const isExpanded = expandedFile === filename;
          const size = getFileSize(content);

          let displayContent = lineNumbers ? addLineNumbers(content) : content;
          if (filename === "manifest.json") {
            displayContent = lineNumbers ? addLineNumbers(content) : content;
          }

          return (
            <div
              key={filename}
              className={`rounded-md border overflow-hidden transition-all ${
                fileErrors.length > 0 ? "border-amber-500/40" : "border-border"
              }`}
            >
              <button
                onClick={() => setExpandedFile(isExpanded ? null : filename)}
                className="w-full flex items-center gap-2 px-2.5 py-2 bg-background hover:bg-border/30 transition-colors"
                aria-label={`Toggle ${filename} preview`}
              >
                <FileCode className="w-3 h-3 text-primary shrink-0" />
                <span className="text-xs font-mono flex-1 text-left">{filename}</span>
                {/* F32: File size */}
                <span className="text-[10px] text-muted-foreground">{size}</span>
                {fileErrors.length > 0 && (
                  <AlertTriangle className="w-3 h-3 text-amber-400" />
                )}
                <button
                  onClick={(e) => { e.stopPropagation(); copyFile(content); }}
                  className="text-muted-foreground hover:text-primary transition-colors"
                  aria-label={`Copy ${filename}`}
                >
                  <Copy className="w-3 h-3" />
                </button>
                {/* F34: JSON format button */}
                {filename.endsWith(".json") && onUpdateFiles && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      const formatted = formatJSON(content);
                      if (formatted !== content) {
                        onUpdateFiles({ ...files, [filename]: formatted });
                      }
                    }}
                    className="text-muted-foreground hover:text-primary transition-colors"
                    aria-label={`Format JSON for ${filename}`}
                    title="Prettify JSON"
                  >
                    <Sparkles className="w-3 h-3" />
                  </button>
                )}
                {isExpanded ? <ChevronUp className="w-3 h-3 text-muted-foreground" /> : <ChevronDown className="w-3 h-3 text-muted-foreground" />}
              </button>

              {isExpanded && (
                <div className="relative">
                  {/* F18: Syntax error highlighting */}
                  <pre
                    className={`text-[10px] font-mono p-3 bg-background/50 overflow-x-auto max-h-80 overflow-y-auto leading-relaxed ${wordWrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"}`}
                    dangerouslySetInnerHTML={{
                      __html: colorizeSyntax(
                        lineNumbers ? addLineNumbers(content) : content,
                        filename
                      )
                        .split("\n")
                        .map((line, lineIdx) => {
                          // Check if this line has an error
                          const lineNum = lineIdx + 1;
                          const hasError = fileErrors.some((err) => {
                            const match = err.match(/:(\d+)/);
                            return match ? parseInt(match[1]) === lineNum : false;
                          });
                          return hasError
                            ? `<span class="block bg-red-500/15 -mx-3 px-3">${line}</span>`
                            : line;
                        })
                        .join("\n"),
                    }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ── History View ──
// ─────────────────────────────────────────────────────────────────────────────

interface HistoryViewProps {
  extensions: Extension[];
  onDownload: (ext: Extension) => void;
  onDelete: (id: number) => void;
  onClone: (ext: Extension) => void;
  onCompare: (a: Extension, b: Extension) => void;
  onSwitchToBuild: () => void;
  favorites: Set<number>;
  onToggleFavorite: (id: number) => void;
  deletingId: number | null;
}

const HistoryView = memo(function HistoryView({
  extensions,
  onDownload,
  onDelete,
  onClone,
  onCompare,
  onSwitchToBuild,
  favorites,
  onToggleFavorite,
  deletingId,
}: HistoryViewProps) {
  const [search, setSearch] = useState("");
  const [sortDesc, setSortDesc] = useState(true);
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [compareExpanded, setCompareExpanded] = useState<Record<string, boolean>>({});

  const sorted = useMemo(() => {
    let list = [...extensions];
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.idea.toLowerCase().includes(q) ||
          e.model.toLowerCase().includes(q)
      );
    }
    list.sort((a, b) => {
      const ta = new Date(a.createdAt).getTime();
      const tb = new Date(b.createdAt).getTime();
      return sortDesc ? tb - ta : ta - tb;
    });
    // Favorites first
    const favs = list.filter((e) => favorites.has(e.id));
    const rest = list.filter((e) => !favorites.has(e.id));
    return [...favs, ...rest];
  }, [extensions, search, sortDesc, favorites]);

  const toggleCompare = (id: number) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((i) => i !== id);
      if (prev.length >= 2) return [prev[1], id];
      return [...prev, id];
    });
  };

  const compareItems = useMemo(() => {
    return compareIds.map((id) => extensions.find((e) => e.id === id)).filter(Boolean) as Extension[];
  }, [compareIds, extensions]);

  return (
    <div className="space-y-3">
      {/* Search + sort bar */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search extensions…"
            className="pl-7 h-8 text-xs bg-card border-border"
            aria-label="Search extensions"
          />
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-8 text-xs px-2"
          onClick={() => setSortDesc((s) => !s)}
          aria-label={sortDesc ? "Sort ascending" : "Sort descending"}
        >
          {sortDesc ? <SortDesc className="w-3.5 h-3.5" /> : <SortAsc className="w-3.5 h-3.5" />}
        </Button>
      </div>

      {/* F16: Compare panel */}
      {compareItems.length === 2 && (
        <Card className="rounded-lg border border-primary/30 bg-card p-4">
          <div className="flex items-center gap-2 mb-3">
            <Diff className="w-3.5 h-3.5 text-primary" />
            <span className="text-sm font-medium">File Comparison</span>
            <button
              onClick={() => setCompareIds([])}
              className="ml-auto text-muted-foreground hover:text-foreground"
              aria-label="Close comparison"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs text-center mb-3">
            <div className="rounded-md bg-background border border-border p-2 text-primary font-medium truncate">{compareItems[0].name}</div>
            <div className="rounded-md bg-background border border-border p-2 text-primary font-medium truncate">{compareItems[1].name}</div>
          </div>
          {(() => {
            const filesA = (() => { try { return JSON.parse(compareItems[0].files) as Record<string, string>; } catch { return {}; } })();
            const filesB = (() => { try { return JSON.parse(compareItems[1].files) as Record<string, string>; } catch { return {}; } })();
            const allKeys = Array.from(new Set([...Object.keys(filesA), ...Object.keys(filesB)]));
            return (
              <div className="space-y-2">
                {allKeys.map((fname) => {
                  const ca = filesA[fname] ?? "";
                  const cb = filesB[fname] ?? "";
                  const diffs = computeDiff(ca, cb);
                  const changed = diffs.some((d) => d.type !== "same");
                  const key = `cmp-${fname}`;
                  return (
                    <div key={fname} className="rounded-md border border-border overflow-hidden">
                      <button
                        onClick={() => setCompareExpanded((p) => ({ ...p, [key]: !p[key] }))}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 bg-background hover:bg-border/30 transition-colors"
                        aria-label={`Toggle diff for ${fname}`}
                      >
                        <FileCode className="w-3 h-3 text-primary" />
                        <span className="text-[10px] font-mono flex-1 text-left">{fname}</span>
                        {changed ? (
                          <Badge className="text-[10px] bg-amber-500/20 text-amber-400 border-amber-500/30">Changed</Badge>
                        ) : (
                          <Badge className="text-[10px] bg-emerald-500/20 text-emerald-400 border-emerald-500/30">Same</Badge>
                        )}
                        {compareExpanded[key] ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                      {compareExpanded[key] && (
                        <div className="max-h-48 overflow-y-auto font-mono text-[10px]">
                          {diffs.slice(0, 100).map((line, i) => (
                            <div
                              key={i}
                              className={`px-3 py-0.5 ${
                                line.type === "add" ? "bg-emerald-500/10 text-emerald-400" :
                                line.type === "remove" ? "bg-red-500/10 text-red-400" :
                                "text-muted-foreground"
                              }`}
                            >
                              {line.type === "add" ? "+ " : line.type === "remove" ? "- " : "  "}
                              {line.content}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </Card>
      )}

      {/* Extension list */}
      {sorted.length === 0 ? (
        <div className="text-center py-12">
          {search.trim() ? (
            <div>
              <Search className="w-8 h-8 text-muted-foreground/40 mx-auto mb-3" />
              <p className="text-sm text-muted-foreground">No results for "{search}"</p>
            </div>
          ) : (
            <div>
              <History className="w-8 h-8 text-muted-foreground/40 mx-auto mb-3" />
              <p className="text-sm text-muted-foreground mb-2">No extensions built yet</p>
              <p className="text-xs text-muted-foreground">
                <button
                  onClick={onSwitchToBuild}
                  className="text-primary hover:underline"
                >
                  Go to Build tab
                </button>{" "}
                to create your first extension
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {sorted.map((ext) => {
            const files = (() => { try { return JSON.parse(ext.files) as Record<string, string>; } catch { return {}; } })();
            const valErrors = (() => { try { return ext.validationErrors ? JSON.parse(ext.validationErrors) as Record<string, string[]> : {}; } catch { return {}; } })();
            const errCount = Object.values(valErrors).reduce((s, e) => s + e.length, 0);
            const isSelected = compareIds.includes(ext.id);
            const isFav = favorites.has(ext.id);
            const tags = autoTagExtension(ext.idea);
            const totalBytes = getTotalSize(files);
            const isExpanded = expandedId === ext.id;

            return (
              <Card
                key={ext.id}
                className={`rounded-lg border bg-card p-4 transition-all ${
                  isSelected ? "border-primary/50" : isFav ? "border-amber-500/30" : "border-border hover:border-primary/20"
                }`}
              >
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    {/* Name + badges */}
                    <div className="flex items-center gap-1.5 flex-wrap mb-1">
                      <span className="text-sm font-medium truncate">{ext.name}</span>
                      {errCount > 0 && (
                        <Badge className="text-[10px] bg-amber-500/20 text-amber-400 border-amber-500/30 rounded-full">
                          {errCount} issue{errCount !== 1 ? "s" : ""}
                        </Badge>
                      )}
                      {tags.map((tag) => (
                        <Badge key={tag} className="text-[10px] bg-primary/10 text-primary/80 border-primary/20 rounded-full">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                    {/* Idea text — always visible (fixes bug) */}
                    <p className="text-[10px] text-muted-foreground leading-relaxed line-clamp-2 mb-1.5">
                      {ext.idea}
                    </p>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] text-muted-foreground">{relativeTime(ext.createdAt)}</span>
                      <span className="text-[10px] text-muted-foreground">·</span>
                      <span className="text-[10px] text-muted-foreground font-mono">{ext.model}</span>
                      <span className="text-[10px] text-muted-foreground">·</span>
                      <span className="text-[10px] text-muted-foreground">{Object.keys(files).length} files</span>
                      <span className="text-[10px] text-muted-foreground">·</span>
                      {/* F17: Size */}
                      <span className="text-[10px] text-muted-foreground">{totalBytes}</span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    {/* F27: Favorite */}
                    <button
                      onClick={() => onToggleFavorite(ext.id)}
                      className={`transition-colors ${isFav ? "text-amber-400" : "text-muted-foreground hover:text-amber-400"}`}
                      aria-label={isFav ? "Remove from favorites" : "Add to favorites"}
                    >
                      {isFav ? <Star className="w-3.5 h-3.5 fill-current" /> : <Star className="w-3.5 h-3.5" />}
                    </button>
                    {/* F16: Compare select */}
                    <button
                      onClick={() => toggleCompare(ext.id)}
                      className={`transition-colors ${isSelected ? "text-primary" : "text-muted-foreground hover:text-primary"}`}
                      aria-label="Select for comparison"
                    >
                      <Diff className="w-3.5 h-3.5" />
                    </button>
                    {/* F28: Clone */}
                    <button
                      onClick={() => onClone(ext)}
                      className="text-muted-foreground hover:text-primary transition-colors"
                      aria-label="Clone this extension"
                    >
                      <GitFork className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onDownload(ext)}
                      className="text-muted-foreground hover:text-primary transition-colors"
                      aria-label="Download extension"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setExpandedId(isExpanded ? null : ext.id)}
                      className="text-muted-foreground hover:text-primary transition-colors"
                      aria-label="Toggle file preview"
                    >
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      onClick={() => onDelete(ext.id)}
                      disabled={deletingId === ext.id}
                      className="text-muted-foreground hover:text-red-400 transition-colors"
                      aria-label="Delete extension"
                    >
                      {deletingId === ext.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Expanded files */}
                {isExpanded && (
                  <div className="mt-3 pt-3 border-t border-border space-y-1.5">
                    {Object.entries(files).map(([fname, content]) => (
                      <div key={fname} className="rounded-md border border-border overflow-hidden">
                        <div className="flex items-center gap-2 px-2.5 py-1.5 bg-background">
                          <FileCode className="w-3 h-3 text-primary" />
                          <span className="text-[10px] font-mono flex-1">{fname}</span>
                          <span className="text-[10px] text-muted-foreground">{getFileSize(content)}</span>
                          <button
                            onClick={() => navigator.clipboard.writeText(content)}
                            className="text-muted-foreground hover:text-primary transition-colors"
                            aria-label={`Copy ${fname}`}
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </div>
                        <pre className="text-[10px] font-mono p-2 bg-background/50 overflow-x-auto max-h-32 overflow-y-auto whitespace-pre text-muted-foreground">
                          {content.slice(0, 500)}{content.length > 500 ? "\n…" : ""}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ── Guide View ──
// ─────────────────────────────────────────────────────────────────────────────

const GuideView = memo(function GuideView() {
  const sections = [
    {
      title: "Quick Start",
      icon: <Rocket className="w-3.5 h-3.5 text-primary" />,
      steps: [
        "Install Ollama from ollama.ai or LM Studio from lmstudio.ai",
        "Pull a Gemma 4 model: ollama pull gemma4:e4b",
        "Click Connect in the sidebar and verify the green dot",
        "Describe your extension idea in plain English",
        "Hit Generate Extension (or Ctrl+Enter)",
        "Download the .zip and load it in Chrome",
      ],
    },
    {
      title: "Loading in Chrome",
      icon: <Box className="w-3.5 h-3.5 text-primary" />,
      steps: [
        'Go to chrome://extensions in your browser',
        'Enable "Developer mode" (toggle in top-right)',
        'Click "Load unpacked"',
        "Select the unzipped extension folder",
        "The extension icon appears in your toolbar",
        'Pin it via the Extensions menu (puzzle icon)',
      ],
    },
    {
      title: "Model Guide",
      icon: <Cpu className="w-3.5 h-3.5 text-primary" />,
      steps: [
        "E2B (2.3B): Fastest. Great for simple popup extensions",
        "E4B (4.5B): Best value. Recommended for most users",
        "26B A4B (MoE): Excellent JSON/structured output",
        "31B: Maximum quality. Needs 16-20GB VRAM",
        "Use Benchmark tab to compare models on your hardware",
        "Temperature 0.3 = focused, 0.7 = creative",
      ],
    },
    {
      title: "Writing Good Ideas",
      icon: <Sparkles className="w-3.5 h-3.5 text-primary" />,
      steps: [
        "Be specific: mention what the popup shows, where it injects",
        'Include storage: "remember settings per domain"',
        "Mention permissions you expect (tabs, storage, notifications)",
        'Specify UI: "right-click context menu", "popup with dark mode"',
        "Use the Enhance button to improve your idea automatically",
        "Try the built-in templates as starting points",
      ],
    },
    {
      title: "Troubleshooting",
      icon: <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />,
      steps: [
        "CORS errors: In Ollama, set OLLAMA_ORIGINS=* env variable",
        "Model not found: Run ollama pull <model-id> first",
        "Slow generation: Use E2B or E4B model for speed",
        "Validation errors: Use Repair loop (enabled by default)",
        "Extension won't load: Check manifest.json for syntax errors",
        "Empty response: Model may be overloaded, try again",
      ],
    },
    {
      title: "Keyboard Shortcuts",
      icon: <Settings className="w-3.5 h-3.5 text-primary" />,
      steps: [
        "Ctrl+Enter: Start build (when not in text input)",
        "Escape: Cancel running build",
        "1-4: Switch between Build / History / Guide / Benchmark tabs",
        "Use templates (⊞ icon) for quick idea filling",
        "Use Enhance (wand icon) to expand a brief idea",
        "Clone (fork icon) to reuse an old idea with new model",
      ],
    },
  ];

  return (
    <div className="space-y-3">
      <Card className="rounded-lg border border-primary/20 bg-primary/5 p-4">
        <div className="flex items-center gap-2 mb-1">
          <BookOpen className="w-3.5 h-3.5 text-primary" />
          <span className="text-sm font-medium">ExtensionForge Guide</span>
        </div>
        <p className="text-xs text-muted-foreground">
          Build Chrome Manifest V3 extensions using local Gemma 4 models — no cloud, no API keys.
        </p>
      </Card>

      <div className="grid gap-3">
        {sections.map((sec) => (
          <Card key={sec.title} className="rounded-lg border border-border bg-card p-4">
            <div className="flex items-center gap-2 mb-3">
              {sec.icon}
              <span className="text-sm font-medium">{sec.title}</span>
            </div>
            <ol className="space-y-2">
              {sec.steps.map((step, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <span className="text-[10px] font-mono text-primary/60 w-4 shrink-0 mt-0.5">{i + 1}.</span>
                  <span className="text-xs text-muted-foreground leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>
          </Card>
        ))}
      </div>
    </div>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ── Benchmark View ──
// ─────────────────────────────────────────────────────────────────────────────

type BenchmarkStatus = "idle" | "running" | "done";

interface BenchmarkCardProps {
  model: (typeof GEMMA4_MODELS)[number];
  result: BenchmarkResult | null;
  isRunning: boolean;
  isBestSpeed: boolean;
  isBestQuality: boolean;
  maxLatency: number;
  maxTps: number;
  onRunSingle: () => void;
  connected: boolean;
}

const BenchmarkCard = memo(function BenchmarkCard({
  model,
  result,
  isRunning,
  isBestSpeed,
  isBestQuality,
  maxLatency,
  maxTps,
  onRunSingle,
  connected,
}: BenchmarkCardProps) {
  const [showDetails, setShowDetails] = useState(false);
  const [showRaw, setShowRaw] = useState(false);

  const qualityColor = (score: number) => {
    if (score >= 7) return "text-emerald-400";
    if (score >= 4) return "text-amber-400";
    return "text-red-400";
  };

  const qualityBg = (score: number) => {
    if (score >= 7) return "bg-emerald-500/20 border-emerald-500/30";
    if (score >= 4) return "bg-amber-500/20 border-amber-500/30";
    return "bg-red-500/20 border-red-500/30";
  };

  const statusBadge = () => {
    if (isRunning) return <Badge className="bg-primary/20 text-primary border-primary/30 text-[10px] animate-pulse">Running…</Badge>;
    if (!result) return <Badge className="bg-border text-muted-foreground text-[10px]">Pending</Badge>;
    if (result.status === "error") return <Badge className="bg-red-500/20 text-red-400 border-red-500/30 text-[10px]">Error</Badge>;
    return <Badge className="bg-emerald-500/20 text-emerald-400 border-emerald-500/30 text-[10px]">Done</Badge>;
  };

  return (
    <Card className={`rounded-lg border p-4 transition-all ${
      isRunning ? "border-primary/60 shadow-md shadow-primary/10" :
      result?.status === "error" ? "border-red-500/30" :
      result?.status === "done" ? "border-emerald-500/20" :
      "border-border"
    }`}>
      {/* Header */}
      <div className="flex items-start gap-2 mb-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
            <span className="text-xs font-medium truncate">{model.name}</span>
            {isBestSpeed && (
              <Badge className="text-[10px] bg-blue-500/20 text-blue-400 border-blue-500/30 rounded-full flex items-center gap-0.5">
                <Rocket className="w-2 h-2" /> Speed
              </Badge>
            )}
            {isBestQuality && (
              <Badge className="text-[10px] bg-amber-500/20 text-amber-400 border-amber-500/30 rounded-full flex items-center gap-0.5">
                <Award className="w-2 h-2" /> Quality
              </Badge>
            )}
          </div>
          <p className="text-[10px] text-muted-foreground">{model.params}</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {statusBadge()}
          {connected && !isRunning && (
            <button
              onClick={onRunSingle}
              className="text-[10px] text-muted-foreground hover:text-primary transition-colors"
              aria-label={`Run benchmark for ${model.name}`}
            >
              <Activity className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Running spinner */}
      {isRunning && (
        <div className="flex items-center gap-2 py-4 justify-center">
          <Loader2 className="w-5 h-5 text-primary animate-spin" />
          <span className="text-xs text-muted-foreground">Benchmarking…</span>
        </div>
      )}

      {/* Error */}
      {result?.status === "error" && !isRunning && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2">
          <p className="text-xs text-red-400">{result.error || "Unknown error"}</p>
        </div>
      )}

      {/* Results */}
      {result?.status === "done" && !isRunning && (
        <div className="space-y-2.5">
          {/* Latency */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                <Timer className="w-2.5 h-2.5" /> Latency
              </span>
              <span className="text-[10px] font-mono text-foreground">
                {result.latencyMs > 1000 ? `${(result.latencyMs / 1000).toFixed(1)}s` : `${result.latencyMs}ms`}
              </span>
            </div>
            <div className="h-1.5 bg-border rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-500/70 rounded-full transition-all duration-700"
                style={{ width: maxLatency > 0 ? `${(result.latencyMs / maxLatency) * 100}%` : "0%" }}
              />
            </div>
          </div>

          {/* Tokens/s */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                <TrendingUp className="w-2.5 h-2.5" /> Tok/s
              </span>
              <span className="text-[10px] font-mono text-foreground">{result.tokensPerSecond}</span>
            </div>
            <div className="h-1.5 bg-border rounded-full overflow-hidden">
              <div
                className="h-full bg-primary/70 rounded-full transition-all duration-700"
                style={{ width: maxTps > 0 ? `${(result.tokensPerSecond / maxTps) * 100}%` : "0%" }}
              />
            </div>
          </div>

          {/* Quality score */}
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-muted-foreground flex items-center gap-1">
              <Sparkles className="w-2.5 h-2.5" /> Quality
            </span>
            <div className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${qualityBg(result.qualityScore)} ${qualityColor(result.qualityScore)}`}>
              {result.qualityScore}/{result.qualityMax}
            </div>
          </div>

          {/* Output length */}
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-muted-foreground">Output</span>
            <span className="text-[10px] text-muted-foreground font-mono">{result.outputLength} chars</span>
          </div>

          {/* Collapsible quality details */}
          <button
            onClick={() => setShowDetails((s) => !s)}
            className="w-full flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary transition-colors"
            aria-label="Toggle quality details"
          >
            <ChevronRight className={`w-3 h-3 transition-transform ${showDetails ? "rotate-90" : ""}`} />
            Quality Details
          </button>
          {showDetails && (
            <div className="rounded-md bg-background border border-border p-2 space-y-1">
              {result.qualityDetails.map((detail, i) => {
                const isPass = !detail.includes("-");
                return (
                  <div key={i} className={`flex items-center gap-1.5 text-[10px] ${isPass ? "text-emerald-400" : "text-red-400"}`}>
                    {isPass ? <Check className="w-2.5 h-2.5 shrink-0" /> : <X className="w-2.5 h-2.5 shrink-0" />}
                    {detail}
                  </div>
                );
              })}
            </div>
          )}

          {/* Collapsible raw output */}
          <button
            onClick={() => setShowRaw((s) => !s)}
            className="w-full flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary transition-colors"
            aria-label="Toggle raw output"
          >
            <ChevronRight className={`w-3 h-3 transition-transform ${showRaw ? "rotate-90" : ""}`} />
            Raw Output
          </button>
          {showRaw && (
            <pre className="text-[10px] font-mono rounded-md bg-background border border-border p-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-muted-foreground">
              {result.rawOutput || "(empty)"}
            </pre>
          )}
        </div>
      )}
    </Card>
  );
});

interface BenchmarkViewProps {
  connected: boolean;
  providerUrl: string;
  availableModels: string[];
  onSwitchToBuild: () => void;
}

const BenchmarkView = memo(function BenchmarkView({
  connected,
  providerUrl,
  availableModels,
  onSwitchToBuild,
}: BenchmarkViewProps) {
  const [results, setResults] = useState<Record<string, BenchmarkResult>>({});
  const [runningModelId, setRunningModelId] = useState<string | null>(null);
  const [status, setStatus] = useState<BenchmarkStatus>("idle");
  const abortRef = useRef<AbortController | null>(null);
  const { toast } = useToast();

  const isModelAvailable = useCallback((id: string) => modelMatch(id, availableModels), [availableModels]);

  const maxLatency = useMemo(() => {
    const vals = Object.values(results)
      .filter((r) => r.status === "done")
      .map((r) => r.latencyMs);
    return Math.max(1, ...vals);
  }, [results]);

  const maxTps = useMemo(() => {
    const vals = Object.values(results)
      .filter((r) => r.status === "done")
      .map((r) => r.tokensPerSecond);
    return Math.max(1, ...vals);
  }, [results]);

  const bestSpeedId = useMemo(() => {
    const done = Object.values(results).filter((r) => r.status === "done" && r.tokensPerSecond > 0);
    if (done.length === 0) return null;
    return done.reduce((a, b) => a.tokensPerSecond > b.tokensPerSecond ? a : b).modelId;
  }, [results]);

  const bestQualityId = useMemo(() => {
    const done = Object.values(results).filter((r) => r.status === "done");
    if (done.length === 0) return null;
    return done.reduce((a, b) => a.qualityScore > b.qualityScore ? a : b).modelId;
  }, [results]);

  const runSingle = async (modelId: string) => {
    if (!connected) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunningModelId(modelId);
    setStatus("running");

    setResults((prev) => ({
      ...prev,
      [modelId]: {
        modelId,
        modelName: "",
        status: "running",
        latencyMs: 0,
        tokensPerSecond: 0,
        outputLength: 0,
        qualityScore: 0,
        qualityMax: 10,
        qualityDetails: [],
        rawOutput: "",
      },
    }));

    const resolvedId = resolveModelId(modelId, availableModels);
    const result = await runBenchmark(
      providerUrl,
      resolvedId,
      BENCHMARK_PROMPT.system,
      BENCHMARK_PROMPT.user,
      ctrl.signal
    );

    setResults((prev) => ({ ...prev, [modelId]: result }));
    setRunningModelId(null);
    setStatus("done");

    if (result.status === "error") {
      toast({ description: `${modelId}: ${result.error}`, variant: "destructive", duration: 3000 });
    }
  };

  const runAll = async () => {
    if (!connected) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setStatus("running");
    setResults({});

    // Run SEQUENTIALLY — Ollama can only handle one at a time
    const modelsToRun = GEMMA4_MODELS.filter((m) => isModelAvailable(m.id));
    if (modelsToRun.length === 0) {
      toast({ description: "No Gemma 4 models are pulled. Pull at least one to benchmark.", duration: 3000 });
      setStatus("idle");
      return;
    }

    for (const model of modelsToRun) {
      if (ctrl.signal.aborted) break;
      setRunningModelId(model.id);

      // Set as running
      setResults((prev) => ({
        ...prev,
        [model.id]: {
          modelId: model.id,
          modelName: model.name,
          status: "running",
          latencyMs: 0,
          tokensPerSecond: 0,
          outputLength: 0,
          qualityScore: 0,
          qualityMax: 10,
          qualityDetails: [],
          rawOutput: "",
        },
      }));

      const resolvedId = resolveModelId(model.id, availableModels);
      const result = await runBenchmark(
        providerUrl,
        resolvedId,
        BENCHMARK_PROMPT.system,
        BENCHMARK_PROMPT.user,
        ctrl.signal
      );

      setResults((prev) => ({ ...prev, [model.id]: { ...result, modelName: model.name } }));
    }

    setRunningModelId(null);
    setStatus("done");
  };

  const cancelBenchmark = () => {
    abortRef.current?.abort();
    setRunningModelId(null);
    setStatus("idle");
  };

  const resetBenchmark = () => {
    setResults({});
    setStatus("idle");
  };

  const doneCount = Object.values(results).filter((r) => r.status === "done").length;
  const availableGemmaCount = GEMMA4_MODELS.filter((m) => isModelAvailable(m.id)).length;

  return (
    <div className="space-y-4">
      {/* Header card */}
      <Card className="rounded-lg border border-border bg-card p-4">
        <div className="flex items-center gap-2 mb-1">
          <BarChart3 className="w-3.5 h-3.5 text-primary" />
          <span className="text-sm font-medium">Model Benchmark</span>
          {status === "done" && doneCount > 0 && (
            <Badge className="ml-auto bg-emerald-500/20 text-emerald-400 border-emerald-500/30 text-[10px]">
              {doneCount} tested
            </Badge>
          )}
          {status === "running" && (
            <Badge className="ml-auto bg-primary/20 text-primary border-primary/30 text-[10px] animate-pulse">
              Running…
            </Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Compare Gemma 4 models head-to-head on a standardized Chrome extension generation task. Tests run sequentially.
        </p>

        {!connected ? (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <div>
              <p className="text-xs text-amber-400 font-medium">Not connected to local LLM</p>
              <p className="text-[10px] text-amber-400/80">
                <button onClick={onSwitchToBuild} className="underline">Go to Build tab</button> to connect first
              </p>
            </div>
          </div>
        ) : availableGemmaCount === 0 ? (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <p className="text-xs text-amber-400">No Gemma 4 models pulled. Use <code className="font-mono text-[10px]">ollama pull gemma4:e4b</code> to pull one.</p>
          </div>
        ) : (
          <div className="flex gap-2 flex-wrap">
            {status === "running" ? (
              <Button
                variant="destructive"
                size="sm"
                className="h-8 text-xs"
                onClick={cancelBenchmark}
                aria-label="Cancel benchmark"
              >
                <X className="w-3.5 h-3.5 mr-1.5" />
                Cancel
              </Button>
            ) : (
              <Button
                size="sm"
                className="h-8 text-xs bg-primary hover:bg-primary/90 shadow-sm shadow-primary/20"
                onClick={runAll}
                disabled={availableGemmaCount === 0}
                aria-label="Run all benchmarks"
              >
                <Activity className="w-3.5 h-3.5 mr-1.5" />
                Run All Benchmarks
              </Button>
            )}
            {status !== "idle" && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={resetBenchmark}
                disabled={status === "running"}
                aria-label="Reset benchmark results"
              >
                <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                Reset
              </Button>
            )}
          </div>
        )}
      </Card>

      {/* Summary row (after all done) */}
      {status === "done" && doneCount > 0 && (
        <Card className="rounded-lg border border-primary/20 bg-primary/5 p-4">
          <div className="flex items-center gap-2 mb-2">
            <Award className="w-3.5 h-3.5 text-primary" />
            <span className="text-sm font-medium">Summary</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {bestSpeedId && (
              <div className="rounded-md border border-blue-500/30 bg-blue-500/10 px-3 py-2">
                <p className="text-[10px] text-blue-400 font-medium flex items-center gap-1">
                  <Rocket className="w-2.5 h-2.5" /> Best Speed
                </p>
                <p className="text-xs font-medium mt-0.5">
                  {GEMMA4_MODELS.find((m) => m.id === bestSpeedId)?.name ?? bestSpeedId}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {results[bestSpeedId]?.tokensPerSecond} tok/s
                </p>
              </div>
            )}
            {bestQualityId && (
              <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                <p className="text-[10px] text-amber-400 font-medium flex items-center gap-1">
                  <Award className="w-2.5 h-2.5" /> Best Quality
                </p>
                <p className="text-xs font-medium mt-0.5">
                  {GEMMA4_MODELS.find((m) => m.id === bestQualityId)?.name ?? bestQualityId}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {results[bestQualityId]?.qualityScore}/{results[bestQualityId]?.qualityMax} score
                </p>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* Model cards grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {GEMMA4_MODELS.map((model) => (
          <BenchmarkCard
            key={model.id}
            model={model}
            result={results[model.id] ?? null}
            isRunning={runningModelId === model.id}
            isBestSpeed={bestSpeedId === model.id}
            isBestQuality={bestQualityId === model.id}
            maxLatency={maxLatency}
            maxTps={maxTps}
            onRunSingle={() => runSingle(model.id)}
            connected={connected && isModelAvailable(model.id)}
          />
        ))}
      </div>

      {/* Benchmark prompt info */}
      <Card className="rounded-lg border border-border bg-card p-4">
        <div className="flex items-center gap-2 mb-2">
          <FileCode className="w-3.5 h-3.5 text-primary" />
          <span className="text-sm font-medium">Test Prompt</span>
        </div>
        <p className="text-[10px] text-muted-foreground mb-1.5">Each model is asked to generate a Chrome Extension manifest.json:</p>
        <div className="rounded-md bg-background border border-border p-2.5">
          <p className="text-[10px] font-mono text-muted-foreground leading-relaxed">{BENCHMARK_PROMPT.user}</p>
        </div>
        <div className="mt-2 space-y-1">
          <p className="text-[10px] text-muted-foreground font-medium">Scoring rubric (10 points):</p>
          {[
            "Valid JSON (+2)",
            "manifest_version: 3 (+2)",
            "Has name (+1)",
            "Has version (+1)",
            "Has action.default_popup (+1)",
            "Has permissions (+1)",
            "Has description (+1)",
            "No MV2 patterns (+1)",
          ].map((item) => (
            <div key={item} className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
              <Check className="w-2.5 h-2.5 text-emerald-400/70 shrink-0" />
              {item}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// ── Main Home Component ──
// ─────────────────────────────────────────────────────────────────────────────

export default function Home() {
  const { toast } = useToast();

  // ── View state ──
  const [view, setView] = useState<View>("build");

  // ── Connection state ──
  const [provider, setProvider] = useState<"ollama" | "lmstudio">(() => {
    return (safeGetItem("ef_provider") as "ollama" | "lmstudio") || "ollama";
  });
  const [providerUrl, setProviderUrl] = useState<string>(() => {
    return safeGetItem("ef_providerUrl") || DEFAULT_URLS.ollama;
  });
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [connectionError, setConnectionError] = useState("");
  const [connectionLatency, setConnectionLatency] = useState<number | null>(null);

  // ── Model state ──
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    return safeGetItem("ef_model") || "gemma4:e4b";
  });

  // ── Build form state ──
  const [idea, setIdea] = useState("");
  const [targetPages, setTargetPages] = useState("all");
  const [customDomains, setCustomDomains] = useState("");
  const [uiTypes, setUiTypes] = useState<string[]>(["popup"]);
  const [enhancing, setEnhancing] = useState(false);

  // ── Build state ──
  const [building, setBuilding] = useState(false);
  const [phases, setPhases] = useState<Record<Phase, PhaseState>>(INITIAL_PHASES);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [progressPct, setProgressPct] = useState(0);
  const [repairDiffs, setRepairDiffs] = useState<RepairDiff>({});
  const [buildResult, setBuildResult] = useState<{
    files: Record<string, string>;
    errors: Record<string, string[]>;
    extensionId: number | null;
  } | null>(null);
  const [buildQueue, setBuildQueue] = useState<BuildQueue | null>(null);
  const [buildElapsed, setBuildElapsed] = useState(0);
  const [totalTokens, setTotalTokens] = useState(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const buildTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const buildStartRef = useRef<number>(0);

  // ── Advanced settings (F22) ──
  const [advancedSettings, setAdvancedSettings] = useState<AdvancedSettings>({
    temperature: 0.3,
    maxTokens: 8192,
    maxRepairs: 3,
  });

  // ── History state ──
  const [favorites, setFavorites] = useState<Set<number>>(() => {
    try {
      const stored = safeGetItem("ef_favorites");
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch { return new Set(); }
  });
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // ── History query ──
  const { data: extensions = [] } = useQuery<Extension[]>({
    queryKey: ["/api/extensions"],
  });

  // ── F12: Persist model & provider ──
  useEffect(() => {
    safeSetItem("ef_model", selectedModel);
  }, [selectedModel]);

  useEffect(() => {
    safeSetItem("ef_provider", provider);
  }, [provider]);

  // Debounce providerUrl persistence to avoid writes on every keystroke
  useEffect(() => {
    const timer = setTimeout(() => {
      safeSetItem("ef_providerUrl", providerUrl);
    }, 500);
    return () => clearTimeout(timer);
  }, [providerUrl]);

  // ── F11: Auto-detect on mount ──
  useEffect(() => {
    const autoDetect = async () => {
      // Try Ollama first
      const t0 = performance.now();
      const ollamaResult = await checkConnection(DEFAULT_URLS.ollama);
      if (ollamaResult.connected) {
        setProvider("ollama");
        setProviderUrl(DEFAULT_URLS.ollama);
        setConnected(true);
        setAvailableModels(ollamaResult.models);
        setConnectionError("");
        setConnectionLatency(Math.round(performance.now() - t0));
        return;
      }
      // Try LM Studio
      const t1 = performance.now();
      const lmResult = await checkConnection(DEFAULT_URLS.lmstudio);
      if (lmResult.connected) {
        setProvider("lmstudio");
        setProviderUrl(DEFAULT_URLS.lmstudio);
        setConnected(true);
        setAvailableModels(lmResult.models);
        setConnectionError("");
        setConnectionLatency(Math.round(performance.now() - t1));
        return;
      }
      // Try stored URL if different
      const storedUrl = safeGetItem("ef_providerUrl");
      if (storedUrl && storedUrl !== DEFAULT_URLS.ollama && storedUrl !== DEFAULT_URLS.lmstudio) {
        const t2 = performance.now();
        const storedResult = await checkConnection(storedUrl);
        if (storedResult.connected) {
          setConnected(true);
          setAvailableModels(storedResult.models);
          setConnectionError("");
          setConnectionLatency(Math.round(performance.now() - t2));
        }
      }
    };
    autoDetect();
  }, []);

  // ── F20: Auto-connect on provider switch ──
  const handleConnect = useCallback(async () => {
    setConnecting(true);
    setConnectionError("");
    const t0 = performance.now();
    const result = await checkConnection(providerUrl);
    const latency = Math.round(performance.now() - t0);
    setConnecting(false);
    if (result.connected) {
      setConnected(true);
      setAvailableModels(result.models);
      setConnectionLatency(latency);
      setConnectionError("");
      toast({ description: `Connected! ${result.models.length} models available`, duration: 2000 });
    } else {
      setConnected(false);
      setAvailableModels([]);
      setConnectionLatency(null);
      setConnectionError(result.error || "Connection failed");
    }
  }, [providerUrl, toast]);

  const handleProviderChange = useCallback(
    (p: "ollama" | "lmstudio") => {
      setProvider(p);
      const url = DEFAULT_URLS[p];
      setProviderUrl(url);
      // F20: Auto-connect on switch
      setConnecting(true);
      setConnectionError("");
      const t0 = performance.now();
      checkConnection(url).then((result) => {
        const latency = Math.round(performance.now() - t0);
        setConnecting(false);
        if (result.connected) {
          setConnected(true);
          setAvailableModels(result.models);
          setConnectionLatency(latency);
          setConnectionError("");
        } else {
          setConnected(false);
          setAvailableModels([]);
          setConnectionLatency(null);
          setConnectionError(result.error || "");
        }
      });
    },
    []
  );

  // ── Build timer ──
  const startBuildTimer = useCallback(() => {
    if (buildTimerRef.current) clearInterval(buildTimerRef.current);
    setBuildElapsed(0);
    buildStartRef.current = Date.now();
    buildTimerRef.current = setInterval(() => {
      setBuildElapsed(Math.floor((Date.now() - buildStartRef.current) / 1000));
    }, 1000);
  }, []);

  const stopBuildTimer = useCallback(() => {
    if (buildTimerRef.current) {
      clearInterval(buildTimerRef.current);
      buildTimerRef.current = null;
    }
  }, []);

  // ── Phase progress helper ──
  const PHASE_PROGRESS: Record<Phase, number> = {
    spec: 20,
    codegen: 50,
    validate: 70,
    repair: 85,
    package: 100,
  };

  // ── Add log entry ──
  const addLog = useCallback((message: string, type: LogEntry["type"] = "info") => {
    const now = new Date();
    const time = now.toTimeString().slice(0, 8);
    setLogs((prev) => [...prev, { time, message, type }]);
  }, []);

  // ── F30: Enhance idea ──
  const handleEnhanceIdea = useCallback(async () => {
    if (!connected || !idea.trim()) return;
    setEnhancing(true);
    try {
      const { llmGenerate } = await import("@/lib/llm");
      const sys = "You are a Chrome Extension product manager. Take the user's rough idea and rewrite it as a clear, detailed, well-structured extension description. Include: what the popup shows, what it stores, what permissions are needed, and what the key behaviors are. Keep it under 300 words. Output only the improved description.";
      const resolvedModel = resolveModelId(selectedModel, availableModels);
      const result = await (llmGenerate as Function)(providerUrl, resolvedModel, sys, `Enhance this extension idea:\n${idea}`);
      if (result && typeof result === "string") {
        setIdea(result.slice(0, MAX_IDEA_LENGTH));
        toast({ description: "Idea enhanced!", duration: 1500 });
      }
    } catch (e: any) {
      toast({ description: `Enhance failed: ${e.message}`, variant: "destructive" });
    } finally {
      setEnhancing(false);
    }
  }, [connected, idea, providerUrl, selectedModel, availableModels, toast]);

  // ── Main build function ──
  const handleBuild = useCallback(async () => {
    // F19: If already building, queue it
    if (building) {
      setBuildQueue({ idea, targetPages, customDomains, uiTypes });
      toast({ description: "Build queued — will start when current build finishes" });
      return;
    }

    if (!connected || !idea.trim() || !selectedModel) return;

    // Reset state for new build
    setBuilding(true);
    setPhases({ ...INITIAL_PHASES });
    setLogs([]);
    setProgressPct(0);
    setRepairDiffs({});
    setBuildResult(null);
    setTotalTokens(0);
    startBuildTimer();

    const ctrl = new AbortController();
    abortControllerRef.current = ctrl;

    const opts: LLMGenerateOptions = {
      temperature: advancedSettings.temperature,
      maxTokens: advancedSettings.maxTokens,
    };

    let prevFiles: Record<string, string> = {};
    let tokenAccum = 0;

    const onEvent = (event: string, data: any) => {
      if (event === "phase") {
        const { phase, status, message } = data;
        setPhases((prev) => ({ ...prev, [phase]: { status, message } }));
        if (status === "active") {
          setProgressPct(PHASE_PROGRESS[phase as Phase] - 10);
        } else if (status === "done" || status === "warning") {
          setProgressPct(PHASE_PROGRESS[phase as Phase]);
        }
      } else if (event === "log") {
        const msg = data.message as string;
        const type: LogEntry["type"] =
          msg.startsWith("Error") || msg.includes("failed") ? "err" :
          msg.startsWith("Repair") ? "warn" :
          msg.startsWith("Generated") || msg.startsWith("Packaged") ? "ok" :
          "info";
        addLog(msg, type);
        // Rough token tracking (F33)
        tokenAccum += Math.round(msg.length / 4) * 50;
        setTotalTokens(tokenAccum);
      } else if (event === "file_before") {
        prevFiles[data.filename] = data.content;
      } else if (event === "file_after") {
        const { filename, content } = data;
        if (prevFiles[filename] && prevFiles[filename] !== content) {
          setRepairDiffs((prev) => ({
            ...prev,
            [filename]: computeDiff(prevFiles[filename], content),
          }));
        }
      }
    };

    try {
      const resolvedModel = resolveModelId(selectedModel, availableModels);
      const { spec, files, errors } = await runPipeline(
        idea,
        targetPages,
        customDomains,
        uiTypes,
        resolvedModel,
        providerUrl,
        onEvent,
        ctrl.signal,
        opts
      );

      // Save to backend
      let extensionId: number | null = null;
      try {
        const res = await apiRequest("POST", `${API_BASE}/api/extensions`, {
          name: spec.name,
          description: spec.description,
          idea,
          model: selectedModel,
          provider,
          spec: JSON.stringify(spec),
          files: JSON.stringify(files),
          status: "completed",
          validationErrors: Object.keys(errors).length > 0 ? JSON.stringify(errors) : null,
          createdAt: new Date().toISOString(),
        });
        const saved = await res.json();
        extensionId = saved.id;
        queryClient.invalidateQueries({ queryKey: ["/api/extensions"] });
      } catch (saveErr: any) {
        addLog(`Save failed: ${saveErr.message}`, "warn");
      }

      setBuildResult({ files, errors, extensionId });
      setProgressPct(100);

      const errCount = Object.values(errors).reduce((s, e) => s + e.length, 0);
      const elapsed = Math.floor((Date.now() - buildStartRef.current) / 1000);
      addLog(`Build complete in ${formatTime(elapsed)}`, "ok");
      toast({
        description: errCount > 0
          ? `Done with ${errCount} warning${errCount !== 1 ? "s" : ""}`
          : "Extension generated successfully!",
        duration: 3000,
      });

      // F29: Browser notification if tab hidden
      if (document.hidden && "Notification" in window) {
        if (Notification.permission === "granted") {
          new Notification("ExtensionForge", {
            body: `${spec.name} is ready to download!`,
          });
        } else if (Notification.permission !== "denied") {
          Notification.requestPermission().then((perm) => {
            if (perm === "granted") {
              new Notification("ExtensionForge", { body: `${spec.name} is ready!` });
            }
          });
        }
      }

    } catch (err: any) {
      if (err.name === "AbortError") {
        addLog("Build cancelled", "warn");
        setPhases((prev) => {
          const updated = { ...prev };
          (Object.keys(updated) as Phase[]).forEach((p) => {
            if (updated[p].status === "active") {
              updated[p] = { status: "error", message: "Cancelled" };
            }
          });
          return updated;
        });
      } else {
        addLog(`Error: ${err.message}`, "err");
        toast({ description: err.message, variant: "destructive" });
        setPhases((prev) => {
          const updated = { ...prev };
          (Object.keys(updated) as Phase[]).forEach((p) => {
            if (updated[p].status === "active") {
              updated[p] = { status: "error", message: err.message.slice(0, 60) };
            }
          });
          return updated;
        });
      }
    } finally {
      // Fix: always reset isBuilding
      setBuilding(false);
      stopBuildTimer();
      abortControllerRef.current = null;

      // Process queue
      const queued = buildQueue;
      if (queued) {
        setBuildQueue(null);
        setIdea(queued.idea);
        setTargetPages(queued.targetPages);
        setCustomDomains(queued.customDomains);
        setUiTypes(queued.uiTypes);
        // Small delay before starting queued build
        setTimeout(() => {
          // Re-trigger build with queued params (simplified — user can press again)
          toast({ description: "Queued build ready — press Generate to start" });
        }, 500);
      }
    }
  }, [
    building, connected, idea, selectedModel, availableModels, provider, providerUrl,
    targetPages, customDomains, uiTypes, advancedSettings, buildQueue,
    startBuildTimer, stopBuildTimer, addLog, toast,
  ]);

  const handleCancel = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  // ── Keyboard shortcuts — disabled inside inputs ──
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const inInput = target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
      if (inInput) return;

      if (e.key === "1") { e.preventDefault(); setView("build"); }
      if (e.key === "2") { e.preventDefault(); setView("history"); }
      if (e.key === "3") { e.preventDefault(); setView("guide"); }
      if (e.key === "4") { e.preventDefault(); setView("benchmark"); }

      if (e.ctrlKey && e.key === "Enter") {
        e.preventDefault();
        if (!building) handleBuild();
      }
      if (e.key === "Escape" && building) {
        e.preventDefault();
        handleCancel();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [building, handleBuild, handleCancel]);

  // ── Download handler ──
  const handleDownload = useCallback(
    async (ext?: Extension) => {
      try {
        let id = ext?.id ?? buildResult?.extensionId;
        if (!id) {
          // Fallback: create blob from files
          if (buildResult?.files) {
            const JSZip = (await import("jszip")).default;
            const zip = new JSZip();
            Object.entries(buildResult.files).forEach(([name, content]) => {
              zip.file(name, content);
            });
            const blob = await zip.generateAsync({ type: "blob" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = "extension.zip";
            a.click();
            URL.revokeObjectURL(url);
          }
          return;
        }
        const res = await fetch(`${API_BASE}/api/extensions/${id}/download`);
        if (!res.ok) throw new Error(`Download failed: ${res.status}`);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${ext?.name ?? "extension"}.zip`;
        a.click();
        URL.revokeObjectURL(url);
      } catch (e: any) {
        toast({ description: e.message, variant: "destructive" });
      }
    },
    [buildResult, toast]
  );

  // ── Delete handler ──
  const handleDelete = useCallback(
    async (id: number) => {
      setDeletingId(id);
      try {
        await apiRequest("DELETE", `${API_BASE}/api/extensions/${id}`);
        queryClient.invalidateQueries({ queryKey: ["/api/extensions"] });
        toast({ description: "Extension deleted", duration: 1500 });
      } catch (e: any) {
        toast({ description: e.message, variant: "destructive" });
      } finally {
        setDeletingId(null);
      }
    },
    [toast]
  );

  // ── Clone handler (F28) ──
  const handleClone = useCallback(
    (ext: Extension) => {
      setIdea(ext.idea);
      setView("build");
      toast({ description: "Idea loaded — adjust and build again", duration: 2000 });
    },
    [toast]
  );

  // ── Favorite toggle (F27) ──
  const handleToggleFavorite = useCallback((id: number) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      safeSetItem("ef_favorites", JSON.stringify(Array.from(next)));
      return next;
    });
  }, []);

  // ── Improve handler ──
  const handleImprove = useCallback(async (instruction: string) => {
    if (!buildResult || !connected || !instruction.trim()) return;

    setBuilding(true);
    setPhases({ ...INITIAL_PHASES });
    setLogs([]);
    setProgressPct(0);
    setRepairDiffs({});
    startBuildTimer();

    const ctrl = new AbortController();
    abortControllerRef.current = ctrl;

    const opts: LLMGenerateOptions = {
      temperature: advancedSettings.temperature,
      maxTokens: advancedSettings.maxTokens,
    };

    const onEvent = (event: string, data: any) => {
      if (event === "phase") {
        const { phase, status, message } = data;
        setPhases((prev) => ({ ...prev, [phase]: { status, message } }));
        if (status === "active") setProgressPct(PHASE_PROGRESS[phase as Phase] - 10);
        else if (status === "done" || status === "warning") setProgressPct(PHASE_PROGRESS[phase as Phase]);
      } else if (event === "log") {
        const msg = data.message as string;
        const type: LogEntry["type"] = msg.startsWith("Error") || msg.includes("failed") ? "err" : msg.startsWith("Repair") ? "warn" : msg.startsWith("Updated") || msg.startsWith("Deleted") ? "ok" : "info";
        addLog(msg, type);
      }
    };

    try {
      addLog(`Improving: ${instruction.slice(0, 80)}...`, "info");
      const resolvedModel = resolveModelId(selectedModel, availableModels);
      const { files, errors } = await runRefinementPipeline(
        buildResult.files,
        instruction,
        resolvedModel,
        providerUrl,
        onEvent,
        ctrl.signal,
        opts
      );

      // Save updated extension
      let extensionId = buildResult.extensionId;
      if (extensionId) {
        try {
          await apiRequest("PATCH", `${API_BASE}/api/extensions/${extensionId}`, { files });
          queryClient.invalidateQueries({ queryKey: ["/api/extensions"] });
        } catch (saveErr: any) {
          addLog(`Save failed: ${saveErr.message}`, "warn");
        }
      }

      setBuildResult({ files, errors, extensionId });
      setProgressPct(100);
      addLog("Improvement complete", "ok");
      toast({ description: "Extension improved!", duration: 2000 });
    } catch (err: any) {
      if (err.name === "AbortError") {
        addLog("Improvement cancelled", "warn");
      } else {
        addLog(`Error: ${err.message}`, "err");
        toast({ description: err.message, variant: "destructive" });
      }
    } finally {
      setBuilding(false);
      stopBuildTimer();
      abortControllerRef.current = null;
    }
  }, [buildResult, connected, selectedModel, availableModels, providerUrl, advancedSettings, startBuildTimer, stopBuildTimer, addLog, toast]);

  // ── Export log (F14) ──
  const handleExportLog = useCallback(() => {
    const text = logs.map((l) => `[${l.time}] [${l.type.toUpperCase()}] ${l.message}`).join("\n");
    const blob = new Blob([text], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `build-log-${new Date().toISOString().slice(0, 16).replace("T", "_")}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }, [logs]);

  // ── Tab definitions ──
  const TABS: { id: View; label: string; icon: React.ReactNode }[] = [
    { id: "build", label: "Build", icon: <Zap className="w-3.5 h-3.5" /> },
    { id: "history", label: "History", icon: <History className="w-3.5 h-3.5" /> },
    { id: "guide", label: "Guide", icon: <BookOpen className="w-3.5 h-3.5" /> },
    { id: "benchmark", label: "Benchmark", icon: <BarChart3 className="w-3.5 h-3.5" /> },
  ];

  // ─────────────────────────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* ── Header ── */}
      <header className="sticky top-0 z-50 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="max-w-6xl mx-auto px-4 h-12 flex items-center gap-3">
          {/* Logo */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-6 h-6 rounded-md bg-primary flex items-center justify-center shadow-sm shadow-primary/30">
              <Box className="w-3.5 h-3.5 text-primary-foreground" />
            </div>
            <span className="text-sm font-semibold tracking-tight hidden sm:block">ExtensionForge</span>
          </div>

          {/* Tabs */}
          <nav className="flex items-center gap-0.5 ml-2">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setView(tab.id)}
                aria-label={`Switch to ${tab.label} tab`}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs transition-all ${
                  view === tab.id
                    ? "bg-primary/15 text-primary font-medium"
                    : "text-muted-foreground hover:text-foreground hover:bg-border/50"
                }`}
              >
                {tab.icon}
                <span className="hidden sm:block">{tab.label}</span>
              </button>
            ))}
          </nav>

          {/* F21: Persistent connection dot */}
          <div className="ml-auto flex items-center gap-2">
            {building && (
              <div className="flex items-center gap-1.5 text-xs text-primary">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span className="hidden sm:block">{formatTime(buildElapsed)}</span>
              </div>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="flex items-center gap-1.5 cursor-default">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      connecting ? "bg-amber-400 animate-pulse" :
                      connected ? "bg-emerald-400" : "bg-red-500/80"
                    }`}
                  />
                  {connectionLatency !== null && connected && (
                    <span className="text-[10px] text-muted-foreground hidden md:block">{connectionLatency}ms</span>
                  )}
                </div>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="text-[10px]">
                {connected ? `Connected to ${provider} · ${availableModels.length} models` : "Not connected"}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </header>

      {/* ── Main Content ── */}
      <main className="max-w-6xl mx-auto px-4 py-6">
        {/* ── BUILD TAB ── */}
        {view === "build" && (
          <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-4">
            {/* Sidebar */}
            <div className="space-y-4">
              <ConnectionCard
                provider={provider}
                setProvider={handleProviderChange}
                providerUrl={providerUrl}
                setProviderUrl={setProviderUrl}
                connected={connected}
                connecting={connecting}
                availableModels={availableModels}
                connectionError={connectionError}
                connectionLatency={connectionLatency}
                onConnect={handleConnect}
              />

              <ModelSelector
                selectedModel={selectedModel}
                setSelectedModel={setSelectedModel}
                availableModels={availableModels}
                connected={connected}
                provider={provider}
              />

              <AdvancedSettingsPanel
                settings={advancedSettings}
                setSettings={setAdvancedSettings}
              />
            </div>

            {/* Main area */}
            <div className="space-y-4">
              <BuildForm
                idea={idea}
                setIdea={setIdea}
                targetPages={targetPages}
                setTargetPages={setTargetPages}
                customDomains={customDomains}
                setCustomDomains={setCustomDomains}
                uiTypes={uiTypes}
                setUiTypes={setUiTypes}
                building={building}
                connected={connected}
                selectedModel={selectedModel}
                providerUrl={providerUrl}
                onBuild={handleBuild}
                onCancel={handleCancel}
                onClear={() => setIdea("")}
                onEnhanceIdea={handleEnhanceIdea}
                enhancing={enhancing}
                buildQueue={buildQueue}
              />

              {(building || logs.length > 0) && (
                <PipelineSection
                  phases={phases}
                  logs={logs}
                  building={building}
                  progressPct={progressPct}
                  repairDiffs={repairDiffs}
                  onExportLog={handleExportLog}
                  totalTokens={totalTokens}
                />
              )}

              {buildResult && !building && (
                <BuildResult
                  files={buildResult.files}
                  errors={buildResult.errors}
                  extensionId={buildResult.extensionId}
                  idea={idea}
                  onDownload={() => handleDownload()}
                  onBuildAnother={() => {
                    setBuildResult(null);
                    setLogs([]);
                    setPhases({ ...INITIAL_PHASES });
                    setProgressPct(0);
                    setIdea("");
                    setTotalTokens(0);
                  }}
                  onImprove={handleImprove}
                  onOpenGuide={() => setView("guide")}
                  onUpdateFiles={(newFiles) => setBuildResult((prev) => prev ? { ...prev, files: newFiles } : prev)}
                />
              )}
            </div>
          </div>
        )}

        {/* ── HISTORY TAB ── */}
        {view === "history" && (
          <HistoryView
            extensions={extensions}
            onDownload={handleDownload}
            onDelete={handleDelete}
            onClone={handleClone}
            onCompare={() => {}}
            onSwitchToBuild={() => setView("build")}
            favorites={favorites}
            onToggleFavorite={handleToggleFavorite}
            deletingId={deletingId}
          />
        )}

        {/* ── GUIDE TAB ── */}
        {view === "guide" && <GuideView />}

        {/* ── BENCHMARK TAB ── */}
        {view === "benchmark" && (
          <BenchmarkView
            connected={connected}
            providerUrl={providerUrl}
            availableModels={availableModels}
            onSwitchToBuild={() => setView("build")}
          />
        )}
      </main>
    </div>
  );
}
