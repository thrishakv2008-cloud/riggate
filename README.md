# RigGate — Robotics Pre-Flight Spec & Configuration Auditor

RigGate is a pre-flight safety gate for robotics builders. It inspects **URDF/XML**, **YAML**, and **JSON** robot descriptions—plus optional controller override configs and an intended task/payload note—**before** you spawn a simulation or energize real hardware.

> **Scope & Limitations:** Pre-flight configuration and triage aid—not a certified safety controller, formal verification engine, or replacement for simulation, hardware-in-the-loop (HIL), or bench testing. Cannot verify dynamics/physics, collisions, thermal/E-stop timing, Xacro/ROS macro expansion, or unredacted proprietary specs. Draft patches are unverified syntax edits.

---

## Architecture

RigGate uses a **two-layer hybrid design** so safety-critical checks never rely on probabilistic model guesses:

1. **Deterministic Audit Engine (`src/shared/auditor.ts`) — Source of Truth**
   - Shared TypeScript module executed identically on both client and Node.js server.
   - Parses URDF/XML (`fast-xml-parser`), YAML (`js-yaml`), and JSON (`JSON.parse`) with a 250 KB size guard.
   - Emits structured `BLOCK`, `WARN`, and `PASS` findings with exact key/tag paths, line numbers, **Observed** values, **Expected** constraints, and short **Fix** hints.
   - Covers: inverted/equal bounds (`lower >= upper`), missing or non-positive effort/velocity caps, `NaN`/`Infinity`/`null` values, duplicate joint/link names, broken parent/child frame references, unit mismatches (degree-like radian bounds, millimeter-scale prismatic travel, non-SI units, oversized velocity/acceleration limits), cross-file controller drift, and task/payload contradictions (`kg`, `g`, `lb`, `m/s`, `RPM`, high-speed phrasing, hazard context).

2. **Grounded Engineer Brief (`server/geminiExplainer.ts`) — UX Layer**
   - Server-side Express endpoints (`POST /api/audit`, `POST /api/brief`) call the Gemini API using `@google/genai` with a strict JSON schema:
     - `plain_english_summary` (max 3 sentences)
     - `top_risks` (each citing a real `rule_id` and `path` from deterministic findings)
     - `dry_run_checklist` (3–5 concrete bench verification steps)
     - `human_verification_required` (explicit limits of static checks)
   - Never exposes API keys to the browser and never overrides the deterministic verdict.

### Deterministic vs. AI Responsibilities

| Responsibility | Deterministic Engine | Grounded AI Brief |
| --- | :---: | :---: |
| Syntax & XML/YAML/JSON parsing | Yes | No |
| `BLOCK` / `WARN` / `PASS` verdict | Yes | No |
| Joint bounds, TF refs, unit & drift checks | Yes | No |
| One-click draft numeric fixes & LCS diff | Yes | No |
| Concise plain-English summary & bench checklist | Fallback template | Optional enhancement |
| Inventing numeric safety margins | Forbidden | Forbidden |

---

## Included Fixtures

- **6-DOF Arm — Inverted Elbow Limit (`BLOCK`)**: Inverted elbow bounds, degree-scale wrist limit, and controller velocity drift.
- **Mobile Base — Missing TF Frame & Stale Effort (`BLOCK`)**: Broken parent TF frame, zero effort/velocity caps, `.nan` damping, and huge acceleration.
- **Gripper — Payload vs. Max Force Mismatch (`WARN`)**: Valid JSON gripper whose force and speed caps conflict with a heavy glass beaker task near an operator.
- **Benchtop Rover — Clean Baseline (`PASS`)**: Consistent URDF and controller overrides aligned with a low-speed test track routine.

---

## Environment Variables (Server-Side Only)

Configure secrets in `.env` locally (never commit `.env` to Git) or in your host's **Secrets / Environment Variables** panel:

```bash
# Optional — enables "Gemini Live" Engineer Briefs on the server.
# RigGate runs fully offline with "Grounded Fallback" when unset or rate-limited.
GEMINI_API_KEY="your_gemini_api_key"
```

- **No API key required:** RigGate always runs deterministic checks locally and on the server (**Engine: Hybrid + Fallback**). When `GEMINI_API_KEY` is unset, restricted, or rate-limited, the Engineer Brief automatically drops into **Grounded Fallback** without crashing or faking safety margins.
- **Free-tier quota & error handling:** If the server hits HTTP `429` (`RESOURCE_EXHAUSTED` / rate limit), times out (`8.5s` server / `12s` client), or rejects a key, RigGate preserves the exact deterministic verdict and displays a clear **Grounded Fallback** badge.

---

## Local Development

```bash
# 1. Install dependencies
npm install

# 2. Start full-stack dev server (Express + Vite middleware on port 3000)
npm run dev

# 3. Run automated tests, type-check, and production build
npm test
npm run lint
npm run build
```

### Automated Test Coverage (`tests/riggate.test.ts`)

- **Deterministic (no network or AI key required):**
  - Fixture runner across all four presets (`arm-inverted-elbow`, `mobile-base-tf`, `gripper-payload-mismatch`, `rover-clean-baseline`) with unified count verification and `TASK-MOMENT-ARM` heuristic checks.
  - URDF/XML, YAML, and JSON parser recovery (unclosed opening tags spanning newlines keeping primary line on the opening tag with native `xml:line:*` in secondary metadata, valid multi-line tags, YAML tab indentation, JSON unclosed braces/quotes/bare `NaN`, and `parseBlocked` suppressing fake pass counts).
  - Structural safety checks (duplicate links/joints, broken parent/child refs, self-loops, inverted/equal bounds, cross-file controller drift).
  - Staleness state machine (`src/shared/auditState.ts`) verifying independent edits to `Robot Spec`, `Controller-Set`, and `Intended Task / Payload Note`.
  - Draft fix & diff scoping (`Apply Draft Fix` preserves indentation, produces non-no-op diffs, and recalculates counts cleanly).
  - Export integrity (JSON artifact, GitHub PR Markdown, starter CI gate snippet).
- **Offline / mocked fallback (no live Gemini API calls):**
  - Verifies `generateEngineerBrief` returns the strict fallback JSON schema in grounded-only mode (`GROUNDED_ONLY`) and when `GEMINI_API_KEY` is unset (`MISSING_KEY`). Live Gemini responses are intentionally excluded from automated tests to avoid consuming free-tier quota or flaking offline.

### Shared Deterministic Core & Headless CLI (`src/core/index.ts`, `cli/riggate-audit.ts`)

Both the web UI and the headless CLI import from `src/core/index.ts`—a framework-agnostic, zero-DOM, zero-Vite module—so browser audits and CI checks always produce identical verdicts, blind-spot notes, moment-arm heuristics, skipped coverage items, and SHA-256 digests.

```bash
# Audit a robot spec + controller override + task note
npm run audit -- path/to/robot.urdf \
  --controller path/to/controllers.yaml \
  --task "Move 1.0 kg payload at 0.5 m/s" \
  --json-out riggate-out/riggate-audit.json \
  --md-out riggate-out/riggate-report.md \
  --pr-md-out riggate-out/riggate-pr-checklist.md

# Or run a bundled fixture headlessly
npm run audit -- --fixture rover-clean-baseline --fail-on-warn
```

- **Exit codes:** `0` on `PASS` (or `WARN` without `--fail-on-warn`), `1` on `BLOCK` (or `WARN` with `--fail-on-warn`), `2` on invalid arguments, missing files, or oversized inputs.
- **GitHub Actions workflow:** See `.github/workflows/riggate-preflight.yml` for a starter PR gate designed to run RigGate before `check_urdf`, Xacro expansion, or simulation jobs.

Useful keyboard shortcuts inside the bench:
- `Cmd/Ctrl + Enter` — Run Audit
- `Escape` — Close active drawer/modal or clear focused editor line

---

## Syncing / Exporting to GitHub for Submission

1. **In Google AI Studio:** Open the workspace GitHub sync action to push this repository directly to a new or existing GitHub repo (make sure `.env` stays ignored via `.gitignore`—only `.env.example` should be committed).
2. **Double-check before submitting:**
   - Confirm no API keys appear in committed files or screenshots.
   - Verify all four fixtures hit their expected verdicts via **Run All Fixtures**.
   - Record a short demo walkthrough: *6-DOF Arm (`BLOCK`) → Apply Draft Fix → Re-check live (`WARN` → `PASS`) → Open Before / After Diff → Export PR Checklist / JSON Artifact.*
3. **Optional deployment:** Set `GEMINI_API_KEY` only in your hosting platform's server-side environment variables—never in client `VITE_*` variables.
