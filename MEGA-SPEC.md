# ExtensionForge Mega Overhaul Spec

## FILES TO READ FIRST (critical context)
1. `/home/user/workspace/extbuilder/client/src/lib/constants.ts` -- ALL types (Phase, View, LogEntry etc), BENCHMARK_PROMPT, scoreBenchmarkOutput
2. `/home/user/workspace/extbuilder/client/src/lib/llm.ts` -- ALL exports including runBenchmark, BenchmarkResult, EXTENSION_TEMPLATES, estimateComplexity, runRefinementPipeline
3. `/home/user/workspace/extbuilder/shared/schema.ts` -- GEMMA4_MODELS array (4 models), Extension type
4. `/home/user/workspace/extbuilder/client/src/pages/home.tsx` -- current implementation to study structure

## ARCHITECTURE
- React + Tailwind + shadcn/ui, dark theme (class="dark"), purple accent (HSL 260 70% 58%)
- ALL LLM calls are CLIENT-SIDE (browser fetches to localhost). Backend only stores data + serves zips.
- API_BASE from constants.ts. apiRequest and queryClient from "@/lib/queryClient"
- Views: "build" | "history" | "guide" | "benchmark" (4 tabs in header)

## IMPORT MAP
```tsx
import { useState, useRef, useCallback, useEffect, useMemo, memo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { checkConnection, runPipeline, runRefinementPipeline, runBenchmark, estimateComplexity, EXTENSION_TEMPLATES, type LLMGenerateOptions, type BenchmarkResult } from "@/lib/llm";
import { GEMMA4_MODELS, type Extension } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
// import ANY lucide-react icons needed
import { API_BASE, MAX_IDEA_LENGTH, INITIAL_PHASES, PHASE_LABELS, PHASE_TOOLTIPS, BENCHMARK_PROMPT, scoreBenchmarkOutput, formatTime, relativeTime, type Phase, type PhaseStatus, type PhaseState, type LogEntry, type View } from "@/lib/constants";
```

## FEATURE: MODEL BENCHMARKING PANEL (the main new feature)

### Tab: "Benchmark" (4th tab in nav, icon: BarChart3 or Activity)

Shows a panel that:
1. Requires connection to Ollama/LM Studio (show warning if not connected)
2. Shows all 4 Gemma 4 models in a grid/table
3. "Run All Benchmarks" button starts the standardized test
4. For each available model, call `runBenchmark(providerUrl, modelId, BENCHMARK_PROMPT.system, BENCHMARK_PROMPT.user, signal)`
5. Run benchmarks SEQUENTIALLY (not parallel -- Ollama can only run one at a time)
6. Show results side-by-side in a comparison table:
   - Model name
   - Status badge (pending/running/done/error)
   - Latency (ms) with bar visualization
   - Tokens/second with bar visualization
   - Quality score (X/10) with color coding (0-3 red, 4-6 amber, 7-10 green)
   - Quality details (collapsible)
   - Raw output (collapsible)
7. Can also benchmark individual models with a "Run" button per row
8. Show "Best for speed" and "Best for quality" badges on winners
9. Store benchmark results in state (not persisted to DB -- ephemeral)
10. "Cancel" button to abort mid-benchmark

### Benchmark UI Layout
- Top: "Model Benchmark" heading + "Run All" button + cancel button
- Main: 4-column comparison cards (or responsive 2-col on smaller screens)
- Each card shows: model name, status, latency bar, tok/s bar, quality score donut/badge, expand for details

## 25 NEW FEATURES (numbered F11-F35)

### F11: Provider Auto-detect
On page load, automatically try connecting to Ollama (port 11434) then LM Studio (port 1234). If one connects, auto-set provider.

### F12: Model Memory
Remember the last selected model and provider in localStorage. Restore on next visit.

### F13: Build Time Estimation
Before clicking build, show estimated time based on selected model's speed rating + complexity estimate.

### F14: Export Build Log
"Export Log" button to download the complete build log as a .txt file.

### F15: Extension Preview Mockup
After build, show a mini Chrome toolbar mockup with the extension's popup rendered as a preview card.

### F16: Multi-extension Comparison
In History, ability to select 2 extensions and view them side-by-side (file diff).

### F17: Extension Size Calculator
Show total size of generated files (sum of all file content lengths) in the build result.

### F18: Syntax Error Highlighting
In the file preview, highlight lines that have validation errors with a red background.

### F19: Build Queue
If user starts a new build while one is running, queue it instead of blocking.

### F20: Auto-connect on Provider Switch
When switching between Ollama/LM Studio, automatically try to connect.

### F21: Connection Health Indicator
Show a persistent small dot in the header showing connection status (green=connected, red=disconnected).

### F22: Advanced Settings Panel
Collapsible panel with: temperature slider (0.0-1.0), max tokens (1024-16384), max repair attempts (1-5).

### F23: Build Cost Estimator
Show estimated token usage for the build based on complexity.

### F24: Quick Actions Toolbar
After build, show a row of quick action buttons: Download, Copy All Files, Open Guide, Build Another, Improve.

### F25: Model Speed Comparison
In model selector, show relative speed bars (visual comparison of model speeds).

### F26: Extension Category Tags
Auto-tag generated extensions with categories (Productivity, Privacy, Developer Tools, etc.) based on the idea text.

### F27: Favorite Extensions
Star/favorite extensions in history for quick access.

### F28: Duplicate Extension
"Clone" button on history items to re-run with the same idea but potentially a different model.

### F29: Build Progress Notification
When build completes and the tab is in background, show a browser notification.

### F30: Idea Enhancement
"Enhance Idea" button that sends the idea to the LLM to get a more detailed, better-structured version before building.

### F31: Connection Latency Display
Show the ping/latency to the local server next to the connection status.

### F32: File Size Per File
In the file preview, show the byte size of each file.

### F33: Total Build Token Count
Track and display estimated total tokens used across all LLM calls in a build.

### F34: JSON Formatter/Beautifier
Button in manifest.json preview to auto-format/prettify the JSON.

### F35: Share Extension (Copy Link)
Generate a shareable data URI or base64 encoded link containing the extension files.

## KEY IMPROVEMENTS TO IMPLEMENT

### Bug Fixes
- Fix: `(content as any).__elapsed` mutation on string primitive does nothing (lines 108-110 of llm.ts) -- this data is lost. Track timing separately if needed.
- Fix: History items don't show the idea text by default -- should be visible
- Fix: Empty state in history should link to Build tab
- Fix: Build timer doesn't reset between builds properly 
- Fix: Keyboard shortcuts fire inside text inputs (should be disabled when typing)
- Fix: "Not pulled" badges show even when not connected (should only show when connected)
- Fix: Template selection should scroll to textarea after filling
- Fix: Provider URL input allows arbitrary text with no validation
- Fix: No loading state on delete button
- Fix: Aborted builds don't reset isBuilding if error happens in cleanup

### UI Polish
- Consistent card padding (p-4 everywhere)
- Add subtle animations: fade in on tab switch, slide in on log entries
- Better color contrast for muted-foreground text
- Add aria-labels for accessibility on all icon buttons
- Add placeholder for search in history tab
- Progress bar should animate smoothly, not jump
- Build result should auto-expand first file
- Add "no results" state for filtered history search
- Make file preview syntax coloring work for CSS and HTML too (not just JSON)
- Add word wrap toggle in file preview

### Code Quality
- Remove dead code: the `icon16.png` create+delete on lines 672-674
- Use proper error boundaries
- Memoize expensive computations
- Clean up duplicate "Ctrl+Enter" text generation

## CRITICAL RULES
1. Write the COMPLETE file -- every line of JSX. No placeholder comments.
2. File must compile with zero TypeScript errors.
3. Keep the same import pattern (no new dependencies -- only what's importable from the existing project).
4. Save to: `/home/user/workspace/extbuilder/client/src/pages/home.tsx`
5. The file should be well-organized with clear section comments.
6. All 4 views (build, history, guide, benchmark) must be fully implemented.
7. The benchmark tab is the star feature -- make it visually striking with bar charts and color coding.
