# ExtensionForge Comprehensive Overhaul Spec

## 10 NEW FEATURES

### F1: Extension Templates / Presets
Quick-start templates: "Ad Blocker", "Dark Mode Toggle", "Tab Manager", "Clipboard Manager", "Page Annotator", etc. Clicking a template pre-fills the idea textarea with a well-crafted prompt and auto-selects appropriate UI types and target pages.

### F2: Live File Editor
After generation, users can edit any file inline (CodeMirror-style textarea with syntax highlighting via monospace font + basic coloring). Changes persist and re-downloading gives updated files. This makes it a true IDE-lite.

### F3: Rebuild / Iterate on Existing Extension
"Improve this extension" button on build results and history items. Takes the current files + a user instruction and sends them back through a refinement pipeline (not from scratch). E.g., "Add a settings page" or "Make the popup wider".

### F4: Export Individual Files
Besides downloading the full .zip, let users download or copy individual files. Already have copy; add per-file download buttons.

### F5: Extension Complexity Estimator
Before building, show an estimate: "Simple (2-3 files, ~30s)", "Medium (4-5 files, ~60s)", "Complex (6+ files, ~90s)" based on the idea text analysis (mentions of storage, networking, multiple UIs, etc.).

### F6: Diff View for Repairs
When the repair phase changes files, show a before/after diff so users understand what was fixed. Use a simple inline diff (red/green lines).

### F7: Ollama Model Pull Helper
If a Gemma 4 model isn't pulled, show a one-click "Copy pull command" button and a terminal-style area showing the exact command. Also detect if Ollama is running but no Gemma models are available and suggest which to pull.

### F8: Build History Stats
At the top of the History tab, show aggregate stats: total builds, success rate, most-used model, average build time. Stored in the DB.

### F9: Re-download from History with Updated Files
If a user edits files in the preview, let them re-save to the DB and re-download with those changes.

### F10: Keyboard Shortcuts
- Ctrl/Cmd+Enter: Start build (when idea has text and connected)
- Ctrl/Cmd+Shift+C: Toggle connection
- Escape: Cancel build
- 1/2/3: Switch tabs (Build/History/Guide)

## 100 IMPROVEMENTS (grouped by area)

### LLM Pipeline (1-25)
1. Increase repair prompt context -- include spec + all files for cross-file consistency
2. Add retry with exponential backoff on network errors (not LLM errors)
3. Deduplicate validation errors before sending to repair
4. Track token usage per phase (estimate from response length)
5. Log exact prompts sent to LLM in build log (collapsible "debug" entries)
6. Add a "temperature" slider in advanced settings (default 0.3)
7. Better manifest.json prompt -- explicitly list all required MV3 fields
8. Generate a 16x16 and 48x48 icon placeholder SVG (data:uri in manifest)
9. Add CSS validation -- check for obviously broken rules
10. Validate that popup.html references popup.js and popup.css
11. Validate host_permissions format (must be match patterns)
12. Check for chrome.storage usage without "storage" permission
13. Check for chrome.tabs usage without "tabs" permission
14. Check for chrome.contextMenus without "contextMenus" permission
15. Warn if content_script matches "<all_urls>" (broad permission)
16. Warn if description is empty
17. Repair phase should repair files in parallel (not sequential)
18. Add configurable max repair attempts (default 3)
19. Better error messages -- translate LLM HTTP errors to human-readable
20. Handle 429 rate limiting from Ollama gracefully
21. Track per-file generation time in logs
22. Add a "strict mode" that fails on any validation warnings
23. Generate content.css if content script modifies DOM styling
24. Ensure popup.html has <!DOCTYPE html> and proper meta charset
25. Ensure background.js doesn't reference DOM APIs (document, window)

### UI / UX (26-60)
26. Smooth scroll to pipeline section when build starts
27. Animate phase transitions (fade in active, checkmark on done)
28. Add loading skeleton for history list
29. Pulse animation on the active phase indicator
30. Keyboard navigation through model cards (arrow keys)
31. Focus the idea textarea on page load
32. Auto-resize textarea as user types
33. Show "Press Ctrl+Enter to build" hint below textarea
34. Add a "Clear" button to reset the form
35. Confirmation dialog before deleting from history
36. Toast notifications should auto-dismiss after 4s (not persist)
37. Add a progress bar (not just phases) -- percentage based
38. Show spec details (name, description, permissions) before codegen starts
39. Make the build log copyable as a whole (copy all button)
40. Add line numbers to file preview
41. Syntax highlight JSON in file preview (colorize keys/values)
42. Make history cards expandable to show the original idea
43. Add search/filter to history (by name, model, date)
44. Sort history by date (newest first) -- already done, but add sort toggle
45. Add "Try this idea" button on history items (re-run with same params)
46. Empty state illustration for history (not just icon)
47. Responsive: stack columns on mobile (already 1-col, but improve)
48. Make header sticky with backdrop blur (already done, but add scroll shadow)
49. Add a subtle gradient background (not flat gray)
50. Improve card hover states (slight scale + border glow)
51. Add transition to tab switching (slide or fade)
52. Show model name in build result card
53. Show provider (Ollama/LM Studio) in build result
54. Add a "What's this?" tooltip on each pipeline phase
55. Truncate long extension names in history with ellipsis
56. Add relative timestamps to history ("2 min ago", "yesterday")
57. Debounce the connection check button (prevent double-clicks)
58. Disable "Connect" button while connecting (already done -- verify)
59. Show a disconnection warning if connection drops mid-build
60. Add subtle hover sound effect option (disabled by default)

### Code Quality (61-75)
61. Extract PhaseCard into its own component
62. Extract ConnectionCard into its own component
63. Extract ModelSelector into its own component
64. Extract BuildForm into its own component
65. Extract BuildResult into its own component
66. Extract HistoryList into its own component
67. Extract InstallGuide into its own component
68. Move all constants to a constants.ts file
69. Add TypeScript strict types for all event callbacks
70. Remove any unused imports
71. Consolidate duplicate phase reset logic into a function
72. Add error boundary around the app
73. Use React.memo on expensive list renders (history items)
74. Use useMemo for computed values (gemma4Available, isModelAvailable)
75. Lazy load the InstallGuide tab content

### Styling (76-90)
76. Add a subtle noise/grain texture to the background
77. Improve contrast on muted text (currently hard to read)
78. Add focus-visible outlines for keyboard accessibility
79. Consistent border-radius across all cards (currently mixed)
80. Add a thin purple gradient line under the header
81. Style the scrollbar in build log (thin, dark)
82. Add code syntax coloring for file preview (at least JSON keys)
83. Make badges slightly rounded-full for a modern look
84. Add subtle box-shadow on hover for interactive cards
85. Improve the "Developer mode" toggle illustration in guide
86. Add favicon (currently may be missing or generic)
87. Add a subtle page transition on tab change
88. Make the "Generate Extension" button more prominent (larger, gradient)
89. Add a glowing border effect on the build form when connected
90. Style the select dropdown to match the dark theme better

### Backend / Data (91-100)
91. Add rate limiting on POST /api/extensions (max 10/min)
92. Add index on createdAt for faster history queries
93. Return total count in list endpoint for pagination readiness
94. Sanitize extension names (strip HTML/script tags)
95. Add CORS headers explicitly for the API
96. Set Content-Security-Policy header on the served HTML
97. Add a health check endpoint (GET /api/health)
98. Log errors to console on the server side
99. Handle archiver errors in zip download (pipe error event)
100. Validate :id param is a positive integer in all routes
