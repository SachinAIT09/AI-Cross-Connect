# PowerConnect.AI — Cross-Connection Control Platform

**Codebase & functionality reference.** Proof of concept.

An AI-assisted property assessment platform for residential **cross-connection control** programmes, presented as a module inside the PowerConnect.AI utility shell.

A utility onboards a property dataset, picks a parcel, retrieves aerial and street-level imagery from its coordinates, runs a vision model against it, determines whether any registered well is **on that parcel** by testing it against a live county assessor boundary, has a certified specialist confirm or reject each finding, scores the cross-connection risk, and issues a report that can be transmitted to CCS or KloudGin.

```
Data Sources → Dashboard (work queue) → Property Overview → AI Processing
    → Inspector Review → Risk → Determination + Customer Notice
```

**Design principle.** The utility's own systems are the source of truth. Meters and backflow assemblies are utility assets — permitted, inventoried and annually tested — so the vision model is a *second observer* against them, not the authority. What it contributes is **disagreement**, and a disagreement usually means an unrecorded connection. Billing history and registry records carry more weight than imagery for the question that actually matters: does this property have an auxiliary water supply?

> **Status.** Frontend-only proof of concept. No backend, no database, no authentication. State lives in React and is lost on refresh, and the vision provider's credentials ship to the browser. **Accuracy is not measured and there is no accuracy figure anywhere in the product** — see [§14 Limitations](#14-limitations).

---

## Table of contents

1. [What is real vs. what is simulated](#1-what-is-real-vs-what-is-simulated)
2. [Tech stack](#2-tech-stack)
3. [Running the project](#3-running-the-project)
4. [Environment](#4-environment)
5. [Project structure](#5-project-structure)
6. [Navigation model](#6-navigation-model)
7. [Module: Data Sources](#7-module-data-sources)
8. [Module: Assessment workflow](#8-module-assessment-workflow)
   - [8.8 On-parcel well determination](#88-on-parcel-well-determination--the-clients-second-requirement)
9. [Domain model](#9-domain-model)
10. [Services](#10-services)
11. [Derived layers](#11-derived-layers)
12. [Component catalogue](#12-component-catalogue)
13. [Design system](#13-design-system)
14. [Limitations](#14-limitations)
15. [File index](#15-file-index)

---

## 1. What is real vs. what is simulated

**Read this before demonstrating the product.** Every remaining simulated path is
labelled on screen; this is the consolidated list.

### Genuinely working

| Capability | Where | Notes |
|---|---|---|
| **Vision analysis** | `services/vision.ts` → `bedrock.ts` / `openai.ts` | A real, billed call. **Default is Bedrock (Claude Sonnet 4.5)**; OpenAI is the alternate. Runs **two concurrent passes** — street-level for meters and assemblies, aerial for tanks and wells. |
| **Automatic imagery retrieval** | `services/imagery.ts` → `esriImagery.ts` / `googleImagery.ts` | Esri aerial is **keyless** and composites Web Mercator tiles on a canvas with a zoom ladder and grey-placeholder detection. Google Street View needs a key. |
| **On-parcel well determination** | `services/wellFusion.ts`, `utils/containment.ts`, `services/parcelDataset.ts` | Point-in-polygon against a live county assessor boundary, or an exact registry parcel-identifier match. See §8.8. |
| **Government well registries** | `services/wellDataset.ts` | Five live endpoints: CA DWR OSWCR, SFWMD DBHYDRO, NY DEC, BC GWELLS, Ontario WWIS. Status, permit, completion date, use type and depth are carried where published. |
| **Parcel boundaries** | `services/parcelDataset.ts` | NY statewide public parcels, live. Coverage is 38 of 62 counties — elsewhere returns a typed `no_provider` / `not_found`. |
| **Address geocoding** | `services/geocode.ts` | Live OpenStreetMap Nominatim lookup. |
| **Outbound HTTP discipline** | `services/http.ts` | Per-host rate spacing, timeouts, retry with jitter, `Retry-After`. Covers 9 of 11 outbound calls — **the two vision SDKs bypass it.** |
| **CSV / TSV / JSON parsing** | `utils/datasetImport.ts` | RFC-4180-ish parser with quote and delimiter sniffing. |
| **Every validation figure** | `utils/datasetImport.ts` | Row counts, duplicate IDs, missing coordinates — computed from actual data. |
| **Risk scoring** | `utils/risk.ts`, `utils/riskRules.ts` | Transparent additive model plus three deterministic rules; recalculates live as the inspector decides. |
| **Dashboard KPIs** | `utils/dashboardStats.ts` | Computed from the loaded portfolio and filed determinations. |
| **Detection regions** | `components/AnnotatedImage.tsx` | Returned by the model itself, always captioned **estimated**. |
| **Inspector review & staleness** | `types/assessment.ts` | Decision snapshots and `isReviewStale()`. |
| **Review gate** | `utils/reviewGate.ts` | Unreviewed determinations **cannot** be exported or transmitted — enforced by throwing in the services, not only by disabling controls. |
| **JSON / CSV export** | `services/exportAssessment.ts` | Real downloads, with CSV-injection defence. |
| **CCS / KloudGin handoff** | `services/integrations.ts` | A real HTTPS POST with receipt and reference-id capture. Inert until an endpoint is configured. |
| **Concurrent assessment** | `utils/concurrency.ts`, `services/assessmentRun.ts` | Bounded worker pool; several parcels assessed at once. |

### Simulated or unavailable — and labelled as such in the UI

| Thing | Why | What the user sees |
|---|---|---|
| **`.xlsx` upload** | No XLSX parser is bundled | **Refuses** with "Excel import is not yet supported — re-export as CSV". It no longer fabricates rows. |
| **URL import** | Browser fetch to an arbitrary host is blocked by CORS | **Refuses** with "not yet supported". The URL is still validated first. |
| **Street View** | `VITE_GOOGLE_MAPS_API_KEY` is unset in this build | The imagery strip states "Street View retrieval is not enabled for this environment". Supplying a key removes the message. |
| **CIS records** (meters, assemblies, permits) | No billing-system integration | Labelled "System of record"; empty for imported/ad-hoc parcels |
| **Consumption history** | No billing-system integration | Panel subtitle; empty state for unlinked accounts |
| **Seeded properties & determinations** | No persistence layer | `data/demoData.ts`, `data/demoAssessments.ts`. Imagery reports as archived. |
| **Inspection history** | No system of record | Panel subtitle and doc note |

### Removed rather than labelled

Cut because no caption could make them honest:

- **The 50-metre `on_parcel` proximity band.** `classifyRelevance` returned a tier named `on_parcel` for anything within 50 m of the property's coordinate, gated the well rule, and graded the score 28/14/5 by distance. A well 40 m away — the neighbour's on any normal lot — scored HIGH. **Deleted from `utils/distance.ts`, not deprecated**, so it cannot be imported again. Replaced by real containment (§8.8).
- **The "AI Detection Accuracy" card and its confusion-matrix table.** Both computed over `data/validationSet.ts`, a synthetic fixture whose header declares the rates it was authored to produce. A figure computed from invented adjudications is an invented figure with extra steps. **No replacement number is offered, from any source.** The dashboard now states that accuracy is not yet measured and what would be required to measure it. (An earlier "AI Accuracy 94.2%" literal was removed for the same reason; replacing it with a computation over a fixture repeated the mistake in a harder-to-spot form.)
- **Six of eight AI-processing steps.** "Retrieving street-level imagery", "Running tank detection", "Generating risk assessment" and "Preparing report" were `setTimeout` dwells that did nothing. Only the two steps that actually await something remain.
- **`PropertyRecord.imagery.{satellite,streetView,driveBy}`.** Seeded booleans that rendered "Available — not yet attached" about parcels the app knew nothing about.
- **`simulatedRecordsFor()` in the import paths.** It fabricated rows and presented them as the user's data.

**Important nuance on the samples:** the public datasets are *fabricated data* but not a fabricated *result*. They are pushed through the same parser and validator as an uploaded file, so the warnings shown are genuinely computed — the defects are seeded on purpose so validation has something real to catch.

---

## 2. Tech stack

| Concern | Choice | Version |
|---|---|---|
| UI | React (StrictMode) | ^19.2.7 |
| Language | TypeScript | ~6.0.2 |
| Build | Vite | ^8.1.1 |
| React plugin | `@vitejs/plugin-react` (Oxc) | ^6.0.3 |
| Styling | Tailwind CSS v4 + hand-written CSS | ^4.3.3 |
| Icons | `lucide-react` | ^1.27.0 |
| Class merging | `clsx` | ^2.1.1 |
| AI | `openai` (browser mode) | ^6.49.0 |
| Lint | `oxlint` | ^1.71.0 |

**No router library and no state library.** Navigation is a `WorkflowStage` union in `App.tsx`; state is `useState` plus one context for toasts. That keeps the dependency list at nine packages.

Routing is hand-rolled against `location.hash` — roughly 25 lines in `App.tsx`. It exists so the browser Back and Forward buttons mean something inside the app and the address bar reflects where you are; their absence is one of the things that makes a web app read as a prototype. It is deliberately modest: assessment state lives in memory, so a cold load of `#/assessment` has nothing to restore and falls back to the queue rather than rendering an empty shell. `COLD_START_SAFE` lists the stages that survive a fresh load.

Notable compiler settings (`tsconfig.app.json`): `erasableSyntaxOnly` — which is why every enum-like type is a string-literal union — plus `verbatimModuleSyntax`, `noUnusedLocals` and `noUnusedParameters`.

---

## 3. Running the project

```powershell
npm install
npm run dev       # Vite dev server, http://localhost:5173
npm run build     # tsc -b && vite build → dist/
npm run preview   # serve the production build
npm run lint      # oxlint
```

No test script exists.

**Demo path that costs nothing:** Data Sources → load a public sample → validation → explorer → open a property. The billed vision call only fires on **Start AI Assessment**. Esri aerial retrieval and the well/parcel lookups are free.

---

## 4. Environment

| Variable | Used by | Required |
|---|---|---|
| `VITE_AI_PROVIDER` | `services/vision.ts` | No — `bedrock` (default) or `openai` |
| `VITE_AWS_REGION` | `services/bedrock.ts` | When provider is `bedrock` |
| `VITE_AWS_ACCESS_KEY_ID` | `services/bedrock.ts` | When provider is `bedrock` |
| `VITE_AWS_SECRET_ACCESS_KEY` | `services/bedrock.ts` | When provider is `bedrock` |
| `VITE_OPENAI_API_KEY` | `services/openai.ts` | When provider is `openai` |

`.env` is gitignored; `.env.example` lists the names. Geocoding and all five registries need no key.

**Security:** both providers run in the browser with `dangerouslyAllowBrowser: true`, so their credentials are bundled into client-side JavaScript and readable by anyone who loads the page. Acceptable for a local demo only — proxy through a backend before hosting.

**The AWS credentials are the worse of the two.** An exposed OpenAI key buys an attacker inference on one account; an exposed AWS key pair is account-scoped and reaches whatever else its IAM principal can touch. The key must belong to a dedicated IAM user carrying only the policy below. A backend proxy or a Cognito Identity Pool (short-lived, IAM-scoped credentials) is the actual fix.

### Required IAM policy

`services/bedrock.ts` calls Claude **Sonnet 4.5** through Bedrock's `InvokeModel` endpoint on
`bedrock-runtime`, so the IAM action is **`bedrock:InvokeModel`**.

Bedrock's newer Mantle endpoint (`bedrock-mantle.{region}.api.aws`) needs a *different* action,
`bedrock-mantle:CreateInference`, and serves a different model set (Opus 4.7+, Opus 5, Sonnet 5,
Haiku 4.5, Fable 5 — Sonnet 4.5 is not on it). Granting the wrong action produces a 403 naming the
action you did not grant, which reads as though no policy were attached at all.

The full policy, resource-tightening guidance, and a table mapping each 403 message to its cause are
in [`aws/README.md`](aws/README.md); the attachable policy is
[`aws/bedrock-invokemodel-policy.json`](aws/bedrock-invokemodel-policy.json).

Also required, and separate from IAM: **model access** under AWS Console → Bedrock → Model access.
IAM governs whether the principal may call the API; model access governs whether the account may use
that model. Change `BEDROCK_MODEL_ID` in `services/bedrock.ts` to switch model — nothing else in the
code depends on the choice.

---

## 5. Project structure

```
src/
├─ App.tsx                     Stage router, all app state, all handlers
├─ main.tsx                    StrictMode → ToastProvider → App
├─ index.css                   Tokens + full design system (~6,500 lines)
│
├─ types/
│  ├─ assessment.ts            Findings, reviews, decisions, reason codes
│  ├─ platform.ts              Stages, PropertyRecord, CisRecord, ConsumptionProfile, QueueItem
│  └─ dataSource.ts            Dataset, DatasetRow, validation types, row→record promotion
│
├─ data/
│  ├─ demoData.ts              Properties + CIS + billing, work queue, KPIs, history
│  ├─ demoAssessments.ts       Five completed, inspector-signed determinations
│  └─ demoDatasets.ts          Four generated public sample datasets
│
├─ services/                   ← all four unchanged from the original POC
│  ├─ vision.ts                provider seam (bedrock default | openai)
│  ├─ bedrock.ts               Claude Sonnet vision — two concurrent passes
│  ├─ openai.ts                alternate vision provider
│  ├─ visionMerge.ts           merges the street and aerial passes
│  ├─ http.ts                  the one outbound HTTP seam: throttle, retry, timeout
│  ├─ arcgis.ts                shared ArcGIS query layer (point + polygon)
│  ├─ parcelDataset.ts         county assessor parcel boundaries
│  ├─ wellFusion.ts            registry + parcel -> on-parcel determination
│  ├─ imagery.ts               imagery seam (esri | google)
│  ├─ esriImagery.ts           keyless aerial tile compositing
│  ├─ googleImagery.ts         Street View + Static Maps
│  ├─ assessmentRun.ts         headless per-parcel pipeline (batch)
│  ├─ integrations.ts          CCS / KloudGin outbound handoff
│  ├─ wellDataset.ts           Five government registry providers
│  ├─ geocode.ts               Nominatim
│  └─ exportAssessment.ts      JSON + CSV download
│
├─ utils/
│  ├─ confidence.ts            HIGH_CONFIDENCE + 5-bucket strength mapping
│  ├─ distance.ts              Distance formatting + relevance tiers
│  ├─ risk.ts                  Cross-connection risk engine
│  ├─ reconcile.ts             CIS vs imagery comparison, test-overdue check
│  ├─ summary.ts               Natural-language assessment narrative
│  └─ datasetImport.ts         CSV/JSON parsing, column mapping, validation
│
├─ pages/
│  ├─ WorkQueuePage.tsx        Landing page — prioritised worklist (nav: "Dashboard")
│  ├─ DataSourcesPage.tsx      Import → Validate → Explore + summary
│  ├─ DashboardPage.tsx        Programme-wide KPIs and activity (nav: "Programme")
│  ├─ PropertyOverviewPage.tsx Record, CIS, billing, well lookup, imagery, history
│  ├─ AiProcessingPage.tsx     Animated run screen (drives the real pipeline)
│  ├─ AssessmentPage.tsx       Summary, risk, review, reconciliation, registry
│  └─ ReportPage.tsx           Determination + customer notice + exports
│
└─ components/
   ├─ layout/                  AppShell, Sidebar, WorkflowStepper, PageHeader
   ├─ ui/                      SectionCard, StatCard, StatusBadge, RiskGauge, Sparkline
   ├─ datasources/             ImportDatasetPanel, DatasetValidationPanel,
   │                           PropertyExplorer, DataSourceSummary
   └─ (assessment components)  FindingCard, ReviewForm, AnnotatedImage, RiskPanel,
                               AiSummaryCard, ConsumptionPanel, GlobalSearch,
                               AssessmentHistoryPanel, WellMatchPanel, ImageUpload,
                               KpiTile, StrengthMeter, BarRow, Pill, Tag, Notice,
                               Toast, ToastContext, Header
```

---

## 6. Navigation model

`WorkflowStage` (`types/platform.ts`) drives everything:

```ts
type WorkflowStage =
  | 'queue' | 'dashboard' | 'datasources'                  // workspace destinations
  | 'overview' | 'processing' | 'assessment' | 'report';   // assessment spine
```

- **`queue` is the landing stage** and leads the sidebar. There is deliberately no `search` stage — see §8.0.

### Stage IDs vs. sidebar labels — read this before touching navigation

The internal stage identifiers and the labels shown in the sidebar **do not match**, and the two words are crossed over. This is the single most confusing thing in the codebase for a newcomer:

| Sidebar label | Routes to stage | Component | Topbar badge / breadcrumb shows |
|---|---|---|---|
| **Dashboard** | `queue` | `WorkQueuePage` | "Work Queue" |
| **Programme** | `dashboard` | `DashboardPage` | "Dashboard" |
| Data Sources | `datasources` | `DataSourcesPage` | "Data Sources" |
| Active Assessment | `assessment` | `AssessmentPage` | "Assessment Review" |
| Determinations | `report` | `ReportPage` | "Determination" |

So the nav item reading **Dashboard** opens the *work queue*, and the item reading **Programme** opens the *programme dashboard*. In code, `stage === 'dashboard'` means the programme view, **not** the item labelled "Dashboard".

`STAGE_TITLES` is aligned to these labels, so the topbar text and the nav agree. It did not always: the badge read "Work Queue" while the sidebar said "Dashboard".

**No breadcrumbs.** An earlier revision showed a breadcrumb trail on every assessment page in addition to the four-step stepper immediately above it — the same "you are here" fact stated twice, in two different controls, on every screen. The stepper is the better of the two (it also shows what comes next and lets you jump back to a completed step), so the breadcrumb was removed from `PageHeader` on the assessment stages. Data Sources, which has no stepper, keeps its `crumbs` prop.

Because two items are both dashboards and their names cannot distinguish them, each nav item carries a one-line **descriptor** — *"Your review queue"*, *"Portfolio-wide KPIs"*, *"Import & validate parcels"*. A first-time user could not otherwise predict which held what.

### Three nav states, not two

A disabled item is one of two different things and they must not look alike:

| State | Appearance | Example | Tooltip |
|---|---|---|---|
| Available | normal | Dashboard | label only |
| **Locked** — built, nothing to show yet | lock icon, brighter grey | Active Assessment, Determinations | *"available once you open a property from the queue"* |
| **Not built** in this POC | `SOON` chip, dim grey | Well Registries, Inspectors, Settings | *"not wired up in this POC"* |

Every disabled item once said *"not wired up in this POC"*, which was false for working features and made them read as unbuilt. Items also carry an optional `fallback` stage: "Active Assessment" unlocks to the *overview* as soon as a property is open, because standing on the overview **is** having an active assessment.
- **`WORKSPACE_STAGES`** = `['queue', 'dashboard', 'datasources']`. These render *without* the assessment stepper rail — they are places you go, not steps you are in.
- **`reachable`** is derived in `App.tsx`: queue, dashboard and data sources are always available; `overview` unlocks once a property is selected; `assessment` and `report` unlock once findings exist. The sidebar greys out what is not yet reachable, and `navigate()` refuses stages outside the set.
- **`processing`** is explicitly rejected by `navigate()` — a transient run, never a destination.
- **`WorkflowStepper`** renders the four-step spine (Property → AI Analysis → Review → Determination). Only the **active** step shows its one-line hint text under the label; the others carry it in the button's `title` tooltip instead. Rendering all four hints turned the rail into a paragraph and cost a fixed band of vertical space on every assessment screen for information that matters for exactly one step at a time.
- Pressing **`/`** anywhere opens the global search overlay, unless focus is in a text field.

### Where each capability lives

Several capabilities are reachable from more than one screen. This is the map.

| Capability | Screen(s) | Needs the AI run first? |
|---|---|---|
| What to work on next | **Work Queue** — sidebar "Dashboard" (landing page) | No |
| Import / validate a dataset | Data Sources | No |
| Browse dataset records | Data Sources → Explorer | No |
| Find one property (address / parcel / GPS) | **Global search overlay** — topbar button or `/` | No |
| **Meter count, assembly, permits, surveys** | **Property Overview → System of record** | **No** — the CIS owns these |
| **Consumption history + auxiliary-supply signal** | **Property Overview** | **No** — billing owns this |
| **Well registry lookup and records table** | **Property Overview** (`Check well dataset`), Assessment → Well Registry | **No** |
| Attach imagery | Property Overview | No |
| Visual detections (tank, well, meter, assembly) | Assessment → Image Evidence, Inspector Review | **Yes** |
| Record reconciliation (CIS vs imagery) | Assessment → Record Reconciliation | **Yes** |
| AI summary narrative | Assessment, Determination | **Yes** |
| Risk score | Assessment, Determination | **Yes** |
| Inspector determination | Assessment → Inspector Review | **Yes** |
| PDF / JSON / CSV / customer notice | Determination | **Yes** |

The distinction that matters: **everything the utility already owns — meter inventory, assembly records, permits, billing history, registry records — is available before any model runs.** Only the imagery-derived observations, and the reconciliation and risk that build on them, require the assessment.

---

## 7. Module: Data Sources

The entry point: how property data gets into the platform before any assessment runs. Three internal steps — **Import → Validate → Explore** — plus a persistent summary panel.

### 7.1 Import (`ImportDatasetPanel.tsx`)

Three methods, each its own card:

| Method | Behaviour |
|---|---|
| **Upload File** | Drag-drop or browse. `.csv` / `.tsv` / `.txt` / `.json` are **read and parsed for real**. `.xlsx` / `.xls` fall back to a stand-in payload (`parsed: false`). |
| **Import from URL** | Accepts a URL with four clickable examples. Simulated — CORS blocks arbitrary cross-origin fetches. |
| **Public Datasets** | Four curated samples (California, Ontario, New York, British Columbia), each mapped to the registry covering that region. |

A four-stage progress strip (Reading source → Parsing rows → Mapping columns → Validating) paces the import so it reads as a pipeline.

### 7.2 Validation (`DatasetValidationPanel.tsx`)

Displays dataset name, import method, source, rows, columns, import time, imported by, and registry region — then the validation results.

**Column checks.** `mapColumns()` matches the header row against alias lists for eight canonical fields (`propertyId`, `address`, `parcelNumber`, `latitude`, `longitude`, `waterDistrict`, `customerId`, `wellIdentifier`). A hit reports the source column it mapped from; a miss is a **fail** for the three required fields (`address`, `latitude`, `longitude`) and a **warning** otherwise.

**Row checks.** Duplicate property IDs, missing/sentinel coordinates (`0,0` is treated as unset, not the Gulf of Guinea), and blank addresses.

**Overall status** is derived: any fail → `Validation Failed`; any warning → `Needs Attention`; otherwise `Ready`. Continue is disabled on `Validation Failed`.

A readiness bar shows assessable rows over total. Rows that fail get a `blockedReason` which follows them into the explorer.

*Verified output for the California sample:* 51 rows, 13 columns, 7 checks passed, 3 warnings (Well Identifier missing · Duplicate Property IDs (3) · Missing Coordinates (9)), 0 failed, 42/51 ready, status **Needs Attention**.

### 7.3 Property Explorer (`PropertyExplorer.tsx`)

A GIS-style record browser over the validated dataset.

- **Columns:** Property ID, Address, Parcel Number, Water District, Assessment Status, Risk, Last Assessment.
- **Search** across address, parcel, customer ID and property ID.
- **Sort** on any column, ascending or descending.
- **Status filters** with live counts: All · Pending · Completed · High Risk · Needs Review · Not assessable.
- **Pagination** at 10/25/50 rows.
- Selecting a row promotes it via `toPropertyRecord()` and opens the **existing, unmodified** Property Overview.
- Rows with a `blockedReason` are dimmed, non-clickable, and show why.

### 7.4 Data Source Summary (`DataSourceSummary.tsx`)

Provenance for whatever assessment is currently staged: property dataset, selected property, coordinates, well registry, satellite images, street view, drive-by photos — each `Ready` / `Pending` / `Not available`, with an "inputs available" meter.

Every state is read from live application state, so the panel **cannot claim an input the assessment does not actually have**.

### 7.5 Dataset library

Session-scoped list of everything imported, with status badges, click-to-switch and remove. No persistence — a refresh clears it.

---

## 8. Module: Assessment workflow

### 8.0 Work Queue (`WorkQueuePage.tsx`) — the landing page, labelled **Dashboard** in the sidebar

"Good morning, R. Alvarez — you have 4 properties awaiting review." Ranked by hazard priority then by how long each has waited, with the **trigger** stated for every row ("Assembly test overdue · irrigation service on file"). Scope toggle (mine / all), priority filter, ageing indicator, plus recent and saved properties.

This exists because a cross-connection programme does not begin with an inspector guessing which address to open — a batch runs across the service area and produces a worklist. It is also why the former **Property Search stage was deleted**: finding one parcel is an occasional lookup (a customer rang in), not a phase of work. That now lives in a global search overlay on the topbar and `/`.

### 8.0b Completed determinations (`data/demoAssessments.ts`)

Five parcels carry a filed determination: findings, per-category inspector decisions with reason codes and audit stamps, and the registry result as the original lookup returned it. Opening any of them — from Recent Assessments, the work queue or search — restores the assessment and lands on the review.

They are fabricated records. What they are **not** is a fabricated result: once loaded they run through the same risk engine, reconciliation and narrative as a live run, so the score you see is computed, not written. Imagery is deliberately absent and reported as archived.

| Parcel | Computed | Status |
|---|---|---|
| 2287 Almond Grove Road, Modesto | **87 CRITICAL** | In review — one category still pending |
| 7740 Okanagan Bench Road, Kelowna | **81 CRITICAL** | In review — assembly referred to field visit |
| 4501 Palm Hollow Court, Wellington | **35 MEDIUM** | Escalated — assembly on file but test overdue |
| 88 Lakeshore Way, Oshawa | **8 LOW** | Assessed — DCVA current, pool permit noted |
| 1420 Riverside Drive, Fresno | **0 LOW** | Assessed — no hazard indicated |

Palm Hollow scoring MEDIUM rather than CRITICAL is the "protection never adds risk" rule working: an assembly *is* on file, which suppresses the unprotected-hazard factor. Less dramatic, defensible.

### 8.1 Programme Dashboard (`DashboardPage.tsx`) — labelled **Programme** in the sidebar

The programme-manager view, not the inspector's.

**Every figure is computed** by `utils/dashboardStats.ts` from the loaded
portfolio and the determinations filed this session. The page previously read
`DASHBOARD_STATS` — thirty-odd module literals — while `DashboardPageProps` did
not even receive `properties`, so importing a customer's dataset changed the work
queue and left the dashboard reporting a different utility's numbers.

Two rules follow from that:

- **Anything the loaded data cannot support is absent, not estimated.** There are
  no month-over-month deltas (the app holds no history), no average review time
  and no inspector roster. An empty portfolio renders zeros or "No data", never a
  placeholder figure.
- **Detection tallies count what an inspector CONFIRMED**, not what the model
  reported. An unreviewed finding is the model's claim, not the programme's.

Cards: properties assessed, awaiting review, high risk open, determinations
filed; scope split (residential / multi-residential / out of scope); average
monthly billing; confirmed wells, multiple meters and tanks; code red, needs
review, assessment progress. Plus a compliance badge for overdue assembly tests
and a Recent Assessments table with clickable rows.

**There is no accuracy card**, deliberately — see §1.

### 8.2 Global search (`GlobalSearch.tsx`)

A modal overlay, opened from the topbar or `/`. Three modes — **Address** (live local match, falling back to a real Nominatim geocode), **Parcel**, **Coordinates** (`lat, lng`, range-validated, registry picked by `providerForCoords()`). Local matches appear as you type. A geocode or coordinate hit that isn't in the index becomes an ad-hoc `PropertyRecord` with an empty CIS and no billing history — reported honestly rather than invented.

### 8.3 Property Overview (`PropertyOverviewPage.tsx`)

The parcel record (address, parcel number, water district, service account, type, year built, status, last inspection); editable coordinates with a geocode button; the registry selector with a **`Check well dataset` button**; an imagery strip showing satellite/street-view/drive-by availability against what is actually attached; **automatic imagery retrieval** (see below); the `ImageUpload` control; and prior inspection history.

**Automatic imagery retrieval (`services/imagery.ts`).** `Fetch Street View` and `Fetch Satellite` pull imagery straight from the parcel coordinates, so an assessment does not depend on someone screenshotting Google Maps by hand.

The two passes have different providers, because the open imagery landscape answers them differently:

| Pass | Default provider | Key required | Why |
|---|---|---|---|
| Aerial (tanks, wells) | **Esri World Imagery** | **none** | Verified to return real imagery at zoom 20 in both the US and Canada, with `Access-Control-Allow-Origin: *`. Satellite retrieval therefore works on a clean checkout. |
| Street-level (meters, assemblies) | **Google Street View Static** | `VITE_GOOGLE_MAPS_API_KEY` | No open equivalent. Coverage *is* the requirement — Rule 2 counts meters visually on the client's explicit instruction, and Mapillary's residential coverage is too sparse to answer it. |

`VITE_AERIAL_PROVIDER` switches the aerial pass between `esri` (default) and `google`. Buttons are gated **per kind**: a missing Google key disables Street View while leaving aerial retrieval available, because withholding the half that is ready helps nobody. Provider attribution is rendered beneath the buttons as a licence condition, not a credit.

Three guards matter more than the fetches themselves, because each failure mode returns something that *looks* like a photograph:

- **Street View is pre-flighted through its metadata endpoint**, which is free and reports `ZERO_RESULTS` for a location Google has never driven. The image endpoint answers those with **HTTP 200 and a grey placeholder**.
- **Esri returns HTTP 200 and a grey "Map data not yet available" card** beyond its native resolution. It is caught by looking at the pixels: sampled colour-bucket count and luminance standard deviation. The thresholds are measured, not guessed — the placeholder scores 16 buckets / stddev 5.5, real tiles from three regions scored 368–567 / 38–53. Both conditions must hold before a tile is rejected, so a genuinely flat scene (snow, water, bare roof) is not thrown away. `fetchEsriSatellite` walks a zoom ladder (20 → 19 → 18) and returns the first level with real pixels, recording the zoom and ground sample distance in the filename.
- **Every response is checked for an `image/*` content type.** A rejected Google key returns 403 with a `text/plain` body, which would otherwise be base64-encoded into a `data:` URL and carried downstream as a tile.

Esri is an **XYZ tile service**, not a centre-on-this-coordinate endpoint, so the aerial image is composed: the tile range is derived from the crop window and drawn onto a canvas. A fixed 3×3 grid is not sufficient — the Modesto demo parcel lands at pixel 252 of 256, hard against a tile edge, and a centred 640×640 crop runs past the block.

The street-level camera is **aimed**: the metadata response gives the panorama's true position, and the heading is the bearing from there to the parcel. Google's default framing points wherever the car was facing, which on a narrow street is often the property opposite — and the meters this pass exists to count are at the front of the right one. Google aerial tiles use `maptype=satellite` rather than `hybrid`: road and label overlays sit on top of the back-yard structures being looked for.

Two guards matter more than the fetch itself, because both failure modes return something that *looks* like a photograph:

- **Street View is pre-flighted through its metadata endpoint**, which is free and reports `ZERO_RESULTS` for a location Google has never driven. The image endpoint answers those with **HTTP 200 and a grey placeholder** — attached blindly, that becomes evidence the model is asked to assess.
- **Every response is checked for an `image/*` content type.** A rejected key returns 403 with a `text/plain` body, which would otherwise be base64-encoded into a `data:` URL and carried downstream as a tile.

The street-level camera is **aimed**: the metadata response gives the panorama's true position, and the heading is the bearing from there to the parcel. Google's default framing points wherever the car was facing, which on a narrow street is often the property opposite — and the meters this pass exists to count are at the front of the right one. Aerial tiles use `maptype=satellite` rather than `hybrid`: road and label overlays sit on top of the back-yard structures being looked for.

**The registry lookup is standalone here.** A specialist can enter an address, geocode it, and immediately query the government well registry — seeing well IDs, counts, distances and relevance tiers in a full `WellMatchPanel` — *without* attaching imagery or spending a model call. The AI run queries the registry too (step 3 of the processing screen), but it is not a prerequisite. Results appear as a summary notice plus a **Well Registry Results** panel.

**The launch strip.** `Start AI Assessment` lives at the foot of the **Property Imagery** card, directly under the upload zone — the action sits with the prerequisite it depends on. It doubles as the readiness indicator, naming the specific blocker ("Attach at least one image above" vs "Set a latitude and longitude"), and is the page's only Start button. Earlier revisions had three competing copies: a header button, a "not ready" notice, and a footer banner below the history panel — none of them next to the uploader.

**Opening a property that already has a determination.** If `storedAssessmentFor()` finds a filed assessment for the parcel, the app restores it and lands on **Assessment Review** rather than a blank overview. This is why the "Recent Assessments" table works: a row advertising completed, escalated, inspector-signed work has to open the work it advertises.

> **Removed:** a four-tile KPI strip (Coordinates · Images · Well dataset · Well records) that sat above the parcel record. On a fresh, unassessed property three of the four tiles read "0", "Idle" or "—" — a headline row announcing that nothing had happened yet, directly above cards containing the same four facts. Deleted rather than filled in, since the facts belong to the cards below, not a summary of them.

### 8.3b Naming: what the client sees vs. what the record keeps

Every screen calls the analysis **"Automated Image Analysis"** (`ANALYSIS_ENGINE_LABEL` in
`services/vision.ts`). No screen names a vendor or a model. Inspectors, supervisors and the
customers who receive a notice are being told *how* their property was assessed, not which model
was under contract — and a vendor name on a determination dates the document the moment the engine
is upgraded.

The precise engine identity is **not discarded**, because a determination that cannot say what
produced its findings is a defect in the regulatory record. It travels in the audit artefacts
instead: `analysisEngine` in the JSON export and an `analysis_engine` column in the CSV. That is
what a compliance analyst opens when they need to establish provenance, and it is not what a
customer reads.

The same rule governs configuration. A disabled retrieval button says *"Street View retrieval is
not enabled for this environment"* — it names the capability, not the environment variable. Variable
names live in `.env.example`, where the person who can act on them is looking.

### 8.4 AI Processing (`AiProcessingPage.tsx`)

**Two steps, and both do real work:** Checking the public well registry →
Analysing the attached imagery.

This screen used to show **eight** steps, six of which were `setTimeout` dwells
with labels that claimed work. "Retrieving street-level imagery" fetched
nothing, "Running tank detection" was an 800 ms pause over findings that had
already returned, and "Generating risk assessment" and "Preparing report"
described work that happens synchronously elsewhere. They are removed rather
than reworded, because there is no honest label for a step that does nothing.

The registry step awaits the live government query **and** the on-parcel
determination (§8.8). The vision step awaits the actual provider call. It is
deliberately **one row** even though two passes run, because they are issued
concurrently and land together — splitting them across two rows that each
claimed live inference is exactly the misrepresentation being removed.

`dwell` survives, but only as a minimum on-screen time for a step that is
genuinely running, never as a substitute for one.

- A registry failure is **non-fatal**: marked `Skipped`, the run continues.
- A vision failure **halts** the run and offers Retry — there is no assessment without it.
- An attempt-keyed guard stops React StrictMode's double-effect from firing the billed call twice.

### 8.5 Assessment Review (`AssessmentPage.tsx`)

Two-column layout: the work on the left (`.assess-main`), the score as a sticky rail on the right (`.assess-rail`), collapsing to a single stacked column under 1180px.

- **Left** — the AI Summary narrative, the tab bar, and the active tab's content (see below).
- **Right** — the Property Risk Score panel, `position: sticky` beneath the topbar so the gauge and contributing factors stay visible while the inspector works down the findings. The rail scrolls its own overflow (`max-height: calc(100vh - topbar)`, `overflow-y: auto`) rather than pinning past the viewport, so the Recommended Action at its foot is always reachable regardless of how tall the factor list gets.

Five tabs, **Inspector Review** first:

- **Inspector Review** — progress rail, and one `FindingCard` per category, in an `auto-fit` grid (`.review-grid`, 430px minimum) so cards go one-up in the narrower left column and simply get wider than they were in the old full-width layout.
- **Record Reconciliation** — CIS vs. imagery for meters and assemblies.
- **Image Evidence** — attached imagery with the detection panel described in §11.
- **Well Registry** — the existing `WellMatchPanel` plus a re-check control.
- **History** — prior inspections.

`Re-run analysis` preserves every inspector decision; flipped model assertions surface as stale rather than silently overwriting a sign-off.

> **Removed:** a five-tile KPI strip that sat between the hero row and the tabs. Every figure on it ("Assets flagged", "High confidence", "Meters seen", "Registry") already appeared in the summary card's chip row and the page header, and one tile — "Images 0" — actively contradicted the Image Evidence tab, which correctly reported the determination filed against four archived images. A third copy of the same numbers that disagrees with the other two is not density, it is a defect. The hero row previously stretched the summary card to match the risk panel's height (`align-items: stretch`), which on a typical determination left roughly 500px of empty card below the narrative — replaced by the two-column layout above.

### 8.6 Inspector review (`FindingCard.tsx`)

Each category splits into two visually distinct halves — **this split is the point of the screen**:

- **Left, blue — AI FINDING.** The model's verdict, evidence-strength meter, source tags, the `detected` checkbox, meters visible in imagery, and the model's own notes.
- **Right — INSPECTOR DETERMINATION.** Three outcomes, the specialist's own note, and an audit stamp naming who decided, when, and what the model was asserting at that moment.

**Three outcomes, not two.** `Confirm` · `Reject` · **`Field visit`**. The third is the most common real result of a desktop screen — the imagery is inconclusive and somebody has to go and look. Forcing that into confirm/reject would put a determination on record the inspector never made. The pane accent follows: green confirmed, red rejected, cyan field visit, amber stale.

**Structured reason codes.** Reject and field-visit outcomes require a reason from a fixed list (`REASON_CODES`), not free text — free text cannot be aggregated, so a programme could never answer "why does the model fail here?".

For `meters` and `backflowAssemblies` a third element appears above the split: the **system of record** strip, showing what the CIS holds, what the imagery showed, and whether they agree.

The model-notes and inspector-note fields use `field-sizing: content` (capped at the height of the old fixed `rows=3`/`rows=2` boxes): an empty note collapses to a single line instead of reserving space it isn't using, and a populated one grows up to the old maximum rather than past it — deliberately shrink-only, so no card gets taller than it used to be.

> **Removed:** "Confirm all pending" / "Reject all pending". A single click stamping four regulatory determinations under a named certified specialist is a liability hazard, not a convenience.

### 8.7 Determination (`ReportPage.tsx`)

**Two outputs, not one.** A utility does not file a nine-section PDF for a single-family home — it records a determination internally and sends the customer a letter. Both print from here via a tab switch.

**Assessment Determination** — the internal record. Nine sections: property information, overall risk with gauge and weighted reasons, AI summary, detected assets with inspector determinations and reason codes, registry results, imagery, inspector notes, recommendation, prior history — plus a proof-of-concept disclaimer.

**Customer Notice** — the customer-facing letter. Plain language, states what is required of them, references the account and parcel, and lists the matters to verify. It deliberately **never mentions the AI**: the utility is making the determination and the utility is accountable for it. Content branches on risk tier, and a LOW outcome instead reminds the customer to notify the utility if they later install a well, irrigation, or pool.

`Generate PDF` calls `window.print()` against a print stylesheet that re-grounds the dark theme to white. `Export JSON` and `Export CSV` call the original export service — CSV now carries `decision_reason` and `decided_by` columns appended at the end, so anything parsing by position keeps working.

---

**Review gate.** An unreviewed determination cannot be exported or transmitted.
`utils/reviewGate.ts` requires a decision on every category the imagery actually
analysed; a category no pass examined does not block, because demanding a
decision on evidence nobody has is the opposite of what this protects.

It is enforced by **throwing** inside `exportAssessment` and `integrations`, not
only by disabling the buttons — a disabled control is a courtesy, a throw is a
guarantee. The controls are disabled too, and each states the reason. Batch
results, which are filed with `emptyReviews()`, are blocked by construction.

### 8.8 On-parcel well determination — the client's second requirement

The requirement is **"is there a registered well ON this property?"** A well on a
neighbouring parcel is explicitly not a finding. The build previously answered a
different question and used the right words for it; see §1, *Removed rather than
labelled*.

**Resolution order** (`services/wellFusion.ts`):

1. **Parcel identifier match.** CA OSWCR publishes `APN`, BC GWELLS publishes
   `legal_pid`. An exact match against the property's own parcel number is the
   strongest answer available — it is the authority naming the parcel — and it
   never reads the coordinate, so it is not subject to the accuracy gate below.
2. **Geometry.** Point-in-polygon against a live assessor boundary, with a margin
   sized to the coordinate's accuracy class.
3. **Undetermined.** Neither was possible.

**Accuracy class gates the geometry test** (`types/wellDetermination.ts`). Each
provider declares one, and it is **required** — a new provider without it is a
compile error.

| Provider | Class | Can it answer requirement 2? |
|---|---|---|
| NY DEC | `parcel_scale` | Yes — geometry. The tightest buffer (15 m). |
| BC GWELLS | `driller_report` | Yes — geometry (50 m buffer) **and** `legal_pid`. Per-record `coordinate_acquisition_code` may downgrade. |
| Ontario WWIS | `driller_report` | Geometry only, and no Ontario parcel source is configured — so currently `undetermined`. |
| CA OSWCR | `section_scale` | **Not by coordinate** — records sit at PLSS section centroids, up to a mile out. Yes by `APN`. |
| SFWMD | `section_scale` | **No.** No positional accuracy and no parcel identifier published. |

A `section_scale` coordinate does not get a containment result that is then
caveated — the test is **refused**. This is enforced in the type system:
`testContainment` takes `GeometricAccuracyClass`, which excludes `section_scale`,
so passing one is a compile error and the only route through is the
`supportsGeometry()` guard.

**Five states**, and `ambiguous` / `undetermined` are first class — they route to
inspector review and are **never** collapsed to a boolean anywhere downstream:

```
on_parcel_by_apn  registry names this parcel; coordinate unused
on_parcel         inside the polygon, beyond the buffer
ambiguous         within the buffer of the boundary — needs review
off_parcel        outside, beyond the buffer
undetermined      no boundary available, or the coordinate is too coarse
```

**Distance contributes nothing to the score.** Containment fires the trigger or
it does not. Confidence derives from the resolution method and the accuracy
class, not from metres.

> **Note on real-world behaviour.** In a sample of ~50 live NY DEC wells across
> six counties, roughly **half** landed within 15 m of a parcel boundary and so
> resolve as `ambiguous`. That is the honest answer given coordinate
> uncertainty, but it means a real run routes substantial work to review. The
> buffer is configurable per accuracy class.

---

## 9. Domain model

### 9.1 Assessment (`types/assessment.ts`) — unchanged from the original POC

Four categories, defined once in `CATEGORY_LABELS`: `tanks`, `wells`, `meters` (the only one carrying a `count`), `backflowAssemblies`.

The design keeps **two separate records** per category:

- **`Detection`** — the model's claim: `detected`, `confidence`, `notes`.
- **`CategoryReview`** — the specialist's determination: `status`, `decidedAt`, `note`, plus `modelAsserted` / `modelConfidence` snapshotted at decision time.

`isReviewStale(review, detection)` compares **`detected` only** — confidence jitters on every model call, so comparing it would mark everything stale forever.

`emptyReviews()` is a function, not a shared constant, so no two assessments alias the same objects.

`ReviewStatus` carries four values — `pending`, `confirmed`, `rejected`, `needs_field_visit` — plus `reasonCode` and `decidedBy` on `CategoryReview` for the audit trail a regulator will ask for.

### 9.2 Platform (`types/platform.ts`)

`WorkflowStage`, `RiskTier`, `AssessmentStatus`, `PropertyRecord`, `HistoryEntry`, `RecentAssessment`, `QueueItem`, plus the two records that make the domain work:

- **`CisRecord`** — meter count and serials, backflow assembly (class, install date, last test, next due), well/irrigation/pool permits, last customer survey. The authoritative record.
- **`ConsumptionProfile`** — 24 monthly readings, summer and winter averages, the district median for comparable lots, and a derived `signal` (`normal` / `possible-auxiliary` / `insufficient-data`).

`emptyCisRecord()` and `emptyConsumption()` exist so an ad-hoc or imported parcel can say "no linkage" rather than fabricate one.

### 9.3 Data source (`types/dataSource.ts`)

`Dataset` holds `DatasetRow[]` rather than `PropertyRecord[]` **on purpose** — a row may be incomplete, and the whole point of validation is to surface that instead of coercing it into a clean record. Only passing rows are promoted by `toPropertyRecord()`, which returns `null` for rows without coordinates.

The promoted id is `${dataset.id}:${propertyId}:${rowNumber}`. The `rowNumber` is load-bearing: `propertyId` is **not** guaranteed unique — duplicate identifiers are one of the things validation reports — so keying on it alone would let a duplicate row collide with, and be dropped in favour of, the row it duplicates.

---

## 10. Services

All four are unchanged from the original proof of concept.

### `openai.ts`
`gpt-4o`, `response_format: json_object`. The system prompt explicitly instructs the model to report `detected: false` with low confidence rather than guess, since many of these assets are small, underground, indoors or behind fences. All images go in **one combined request**, which is why no finding can be attributed to a single photograph. `normalizeFindings()` type-checks every field so a malformed response can never produce malformed findings.

### `wellDataset.ts`
Five providers behind a common `WellDatasetProvider` interface; ~1 mile radius; 25-record cap. Shared `queryArcGisFeatureServer()` supports two coordinate strategies — named lat/lng attribute fields, or `useGeometry` reading the feature's point geometry. Haversine distances, sorted nearest-first.

Each provider carries a real data-quality caveat, surfaced in the UI:

| Provider | Caveat |
|---|---|
| CA OSWCR | Often registered to the centre of a 1-mile PLSS section — "nearby", not "this parcel" |
| FL SFWMD | SFWMD district only; a nil result for Tampa Bay means no district data, not no well |
| BC GWELLS | British Columbia only; no unified national API |
| ON WWIS | Contractor self-reported, located to the driller's accuracy |
| NY DEC | Reporting began April 2000; older wells may be absent |

### `geocode.ts`
OSM Nominatim `/search`, `limit=1`. Rate-limited to ~1 req/sec and intended for light use — production should self-host or license a geocoder.

### `exportAssessment.ts`
JSON strips image blobs, keeping `imageCount`. CSV writes one row per category by iterating `CATEGORY_LABELS` (so a new category can never be silently dropped) plus a registry summary row. `neutralizeFormula()` prefixes any cell starting `=`, `+`, `-` or `@` with an apostrophe — notes are free text, so **CSV injection is a real risk** and this closes it. Blob URLs are revoked in a deferred `setTimeout`, because revoking synchronously cancels the download in Firefox and some Safari versions.

---

## 11. Derived layers

### `utils/risk.ts`

A deliberately **transparent additive model** — an inspector has to be able to read why a parcel scored what it did, and defend it. Every point traces to a named factor.

Three rules the model follows deliberately:

1. **One hazard, one factor.** A well seen in imagery and a well in the registry are two observations of the same fact, not two hazards. They collapse into a single auxiliary-supply factor scored on the strongest available evidence.
2. **Protection never adds risk.** A backflow assembly is a *mitigation*: it suppresses the unprotected-hazard factor and is listed under "Mitigating factors". An earlier revision inferred "irrigation present" from a *detected assembly*, which meant finding protection raised the score — backwards, and now fixed.
3. **The system of record outranks the model.** Meter counts come from the CIS. What the model contributes is disagreement with the record, scored on its own as an unrecorded connection.

| Factor | Weight | Source | Trigger |
|---|---|---|---|
| Auxiliary water supply | 30 / 28 / 14 / 5 | Imagery · Registry · Permit | Well visible, or permit on file, or registry on-parcel / nearby / distant |
| Water storage tank | 20 | Imagery | Tank present |
| Billing pattern | 15 | Billing | Summer usage < 62% of district median for comparable lots |
| Unrecorded service connection | 18 | Combined | Imagery shows more meters than the CIS records |
| Dedicated irrigation service | 10 | System of record | CIS meter count ≥ 2, or irrigation permit on file |
| Pool or spa on record | 8 | System of record | Pool permit on file |
| Hazard with no containment | 22 | Combined | Hazard indicated, no assembly on file and none visible |
| Assembly test overdue | 12 | System of record | Annual test past its due date |

Capped at 100. Tiers: `<20` LOW · `<45` MEDIUM · `<70` HIGH · `≥70` CRITICAL. Every factor carries a **source badge** so the score is auditable, and cleared factors stay visible in a disclosure.

`assessRisk()` also returns `requiredProtection` — an indicative containment class (RPZ / DCVA), explicitly framed as indicative because the binding requirement comes from the adopted local ordinance.

**`effectiveDetection()` resolves inspector decisions over the model**: confirmed → true, rejected → false, `needs_field_visit` → the model's claim stands but does *not* count as human verification, pending → the model's claim.

The weights are a demonstration calibration, not an adopted standard.

### `utils/reconcile.ts`

Compares the CIS against the imagery for the two categories that have a system of record. Returns `agree` / `discrepancy` / `no-record` / `not-applicable` with a plain-English implication. `isTestOverdue()` flags a compliance exception independent of anything the model saw.

### Registry staleness

`App.tsx` tracks `matchProviderKey` — which registry actually produced the results on screen — alongside the selected `wellProviderKey`. When they diverge, `registryStale` is true and both the Property Overview and the Well Registry tab show an **"Out of date"** badge, name the registry that returned the data, and offer a re-run.

Without this, changing the dropdown left one region's records on screen under another region's label with nothing marking the mismatch — a compliance defect if screenshotted into a file, not a cosmetic one.

### `utils/summary.ts`

Builds the narrative from the findings on screen. **Not a second AI call** — so it can never disagree with the cards below it, and costs nothing to regenerate as the inspector works. Splits detections into confident (≥ `HIGH_CONFIDENCE`) and tentative, folds in registry corroboration, notes a missing backflow assembly, warns that a nil registry result reflects coverage rather than absence, and closes on whether specialist escalation is warranted.

It also folds in the reconciliation result ("Imagery indicates 2 metered services against 1 on file — an unrecorded connection that should be surveyed") and the consumption signal, because those statements are more useful to an inspector than "the model saw a meter".

> **`utils/detectionBoxes.ts` was deleted.** It generated bounding-box geometry from a *hash of the image id* — no box position was ever real. Regions ARE drawn today, but only the ones the vision model itself returns, and every one is captioned **estimated**: this model localises far less reliably than it classifies, and a tight rectangle implies a precision the coordinates do not carry. See §1.

### `utils/datasetImport.ts`

`parseDelimited()` (quoted fields, escaped quotes, embedded newlines, comma/semicolon/tab sniffing), `parseJsonRows()` (bare arrays, or GeoJSON/ArcGIS-style wrappers), `mapColumns()`, `buildRows()`, `validate()`, `buildDataset()`.

### `utils/distance.ts`

`formatDistance()` and `osmPointUrl()` only — presentation, deciding nothing.

`classifyRelevance()` and the `RELEVANCE_*` maps **were deleted from this file**,
not deprecated, so they cannot be imported again. They returned a tier named
`on_parcel` for anything within 50 m of the property's coordinate and were the
basis of the well rule, the score grading and the registry table caption. See
§1 and §8.8.

### `utils/containment.ts` & `utils/geoProjection.ts`

Point-in-polygon (`point-in-polygon-hao`, exact predicates so the on-edge case is
deterministic) and Esri-ring conversion (`@terraformer/arcgis`, which handles
winding order and hole grouping). Boundary distance is hand-rolled in a local
equirectangular frame — sub-centimetre under 1 km, and no winding subtleties.


## 12. Component catalogue

### Layout
| Component | Role |
|---|---|
| `AppShell` | Topbar + sidebar + stepper rail + page. Owns the `/` shortcut. |
| `Sidebar` | Workspace nav — **Dashboard** (work queue) · **Programme** · Data Sources · Active Assessment · Determinations — plus Administration items marked `SOON`, labelled rather than hidden so the demo shows where the product grows without implying those screens exist. See §6 for the label-to-stage mapping; the two are crossed over. |
| `WorkflowStepper` | Four-step assessment spine with completed-step navigation. Only the active step shows its hint text (§6); the rest carry it in a tooltip. |
| `PageHeader` | Title, subtitle, status meta, actions. Optional `crumbs` prop — used only by Data Sources, which has no stepper to carry that job. |

### UI primitives
`SectionCard` (titled header rail + body, the standard container) · `StatCard` (KPI with status rail, delta and optional sparkline) · `StatusBadge` / `RiskBadge` / `AssessmentStatusBadge` · `RiskGauge` (270° SVG arc, animated via `stroke-dasharray`) · `Sparkline` (self-normalising area + line) · `BarRow` (clamped, so bad input can't overflow the track) · `Pill` · `Tag` · `Notice` · `StrengthMeter`.

`KpiTile` still exists in the tree but has no remaining imports — it backed the two KPI strips removed from Property Overview and Assessment Review. See §15.

### Assessment
`AiSummaryCard` · `RiskPanel` · `AnnotatedImageGrid` · `FindingCard` · `ReviewForm` · `AssessmentHistoryPanel` (timeline on screen, table for print) · `ImageUpload`.

`WellMatchPanel` (tier bars, table, pagination, `25+` cap honesty) is rendered in **two** places, both fed by the same `assessment.wellMatch`: on Property Overview after a standalone lookup, and in the Well Registry tab of the assessment. Neither is a copy — it is one component mounted twice.

`AnnotatedImageGrid` has three states: attached imagery with a detection panel; **archived** (`archivedImageCount` set, viewing a previously filed determination — a real system stores findings, not base64 blobs); and empty.

`ImageUpload` reports files it rejected by name. Dropping a PDF used to do nothing at all, which reads as a broken control rather than a rejected file.

### Data sources
`ImportDatasetPanel` · `DatasetValidationPanel` · `PropertyExplorer` · `DataSourceSummary`.

### Toasts
`ToastProvider` keeps an `aria-live` region **always mounted** — screen readers need it in the DOM before the text changes — and bumps a `seq` key so repeated identical messages are still announced.

---

## 13. Design system

A single stylesheet (`index.css`, ~6,500 lines): `@import "tailwindcss"`, an `@theme` token block, a `:root` alias block, a light-theme override block, then hand-written component classes.

**PowerConnect.AI house style.** The module is styled to read as part of the PowerConnect.AI suite rather than as a standalone tool. Saturated blue surfaces, a gradient header band, an 18px card radius, soft elevation, and Inter throughout.

```
--color-canvas:  #2D49D8   page ground
--color-surface: #213A97   cards
--color-sunken:  #1E327E   panels, inputs, wells
--color-raised:  #2A4AB5   hover, nested chips, row hover
--color-chrome:  #1A2D78   sidebar and topbar
--grad-header:   linear-gradient(90deg, #1F3DBD, #3156F4)
```

Note the inversion: cards are **darker** than the canvas, not lighter. On a saturated ground, elevation is carried by border and shadow rather than by lightness. Accent is `#1E90FF` (buttons, active nav), hovering *lighter* to `#4FAEFF`; the table header is a bright `#2196F3` band.

### Two themes

**Dark is the default.** The `@theme` block *is* the dark theme, so a document with no `data-theme` attribute renders dark — which is what every first-time visitor and every demo gets. Light is opt-in via the header toggle.

- **Mechanism.** Tailwind v4 compiles `@theme` into `@layer theme { :root, :host { … } }` and its utilities into `var(--color-…)` references — real custom properties, never inlined literals. An **unlayered** `:root[data-theme='light']` block therefore re-points both the Tailwind utilities and the hand-written rules at once, winning the cascade twice over (unlayered beats layered; `:root[data-theme]` out-specifies `:root`). No build config, no `@theme inline`, no `!important`.
- **Chrome does not theme.** The sidebar and the gradient topbar stay dark in both themes, so the white PowerConnect wordmark needs no light variant. Only the content area flips. (Azure, Datadog and Linear all do the same — brand chrome is constant.)
- **Alpha tints are theme-agnostic.** The ~170 status tints (`rgba(16,185,129,.2)` and friends) are *not* duplicated per theme: an alpha tint composites against whatever is behind it, so the same declaration is a deep green on the navy card and a pale mint on the white one. Only the paired `-ink` text tokens flip.
- **The `-ink` values are measured, not chosen.** Because the tints are shared, the light inks are constrained by what those tints composite to over white. The obvious 700-weight picks fail: green `#15803d` lands at 4.15 and amber `#b45309` at 4.32, both under the 4.5:1 floor. The shipped values are `#166534` (5.90) and `#92400e` (6.10). Do not "correct" these back toward the intuitive tints.
- **`data-theme` goes on `<html>`**, not on the app wrapper — `body` paints the page ground and sits outside React's `#root`.
- **The preference is the only thing this app persists** (`localStorage`, key `pc-theme`). Everything else is deliberately lost on refresh (§14). A blocking inline script in `index.html` stamps the attribute before first paint; without it a light-theme user gets a dark flash on every load.

### Conventions

- **Self-hosted fonts.** Inter (400/500/600/700) and IBM Plex Mono as local `.woff2`, latin subsets only. Self-hosted rather than CDN-linked because a CDN link risks a silent fallback — which had previously happened, with every glyph really rendering as Segoe UI.
- **`@theme` tokens** use the `--color-*` namespace, required for Tailwind v4 to emit utilities. Each also lands in `:root` as a shorter alias for the hand-written classes; the aliases are `var()` references, so re-pointing the `--color-*` source is enough to theme them.
- **A 4px spacing grid**: `--s-1` (4px) through `--s-6` (32px).
- **Radius scale** `--r-sm` / `--r-md` / `--r-lg` (18px cards), plus `--r-btn` (12px) and `--r-input` (10px) so buttons and inputs don't share a value with chips and badges.
- **One chip geometry, three roles** (`.tag` / `.pill` / `.chip-sector`).
- **Tabular numerals** on every figure that sits in a column or swaps in place.
- **`prefers-reduced-motion`** collapses all transitions and stops the processing-screen ripple.
- **Print stylesheet** re-grounds to white with `!important` regardless of the active theme, forces `print-color-adjust` on table headers and badges, flattens the zebra striping, avoids section breaks, and swaps the history timeline for its table.

### Accessibility

Checked by parsing `index.css`, taking every rule that sets both a `background` and a `color`, resolving the token chain **per theme**, compositing the alpha layers, and computing the real ratio. 232 pairings across the two themes.

Current state — 23 land under 4.5:1, in three groups:

| Count | Pairing | Status |
|---|---|---|
| 18 | white on the brand accent `#1E90FF` — 3.24:1 | **Known, deliberate.** Brand colour, identical in both themes. |
| 2 | white on the table header `#2196F3` — 3.12:1 | **Known, deliberate.** As above. |
| 3 | cyan icons on `--raised` — 3.82:1 | **Passes.** Icons are graphical objects; the floor is 3:1, not 4.5:1. |

So **every text pairing that is not on the brand blue clears AA in both themes.** The brand-blue group is flagged rather than silently fixed: several of those elements (uppercase 600-weight table headers, bold badges) clear the 3:1 large-text floor anyway, but `.btn-primary` at 13px/500 does not. Darkening it is a branding decision, not a styling one.

Three fixes during the theming work were driven by these measurements rather than by eye, and should not be "tidied" back:
- `--muted` / `--muted-dim` sit at **.72 alpha**, not .58/.66 — they are read on `--raised`, where the lower values measure 3.70:1 and 4.29:1.
- Cyan and purple have separate `-ink` variants for use as text on their own tint; the decoration values are too close in hue (3.00–3.78:1).
- The confirm / reject / field buttons use `var(--ink)` on hover rather than `#fff`, so the "hover goes to the extreme" cue survives in both directions.

**Restyle history.** Three passes: glassmorphism and gradients stripped out; an overcorrection that had gone too dark walked back; then the current PowerConnect.AI blue theme, which reintroduced the gradient header, hover elevation and shadows **on purpose** — the earlier "no decoration" stance was a house style for a different brief.

---

## 14. Limitations

**Architecture**
- No backend or database. Refresh loses everything, including the dataset library and any batch run — the sole exception is the light/dark preference in `localStorage` under `pc-theme` (§13).
- Hash-based stage routing only: no deep link to a parcel, no authentication, no multi-user, no tenant scoping.
- Several parcels can now be assessed concurrently (`utils/concurrency.ts`), but the interactive path still holds exactly one assessment and `activePropertyIdRef` deliberately discards any result that lands after a different parcel is opened.
- No automated test runner. Verification is `tsc -b`, `oxlint`, `vite build`, plus Playwright suites driven against the dev server.

**Security**
- **`dangerouslyAllowBrowser: true` exposes the vision provider's credentials to every client.** They are read from `.env` rather than source literals, so they are gitignored and swappable — but Vite inlines them into the built bundle, where anyone can read them out of DevTools. A backend proxy is the only actual fix. Do not host this build publicly, and keep a spend cap on the key.
- **With `VITE_AI_PROVIDER=bedrock` the exposure is larger, not equal.** An OpenAI key buys inference on one account; an AWS key pair is account-scoped. Scope the IAM user to `bedrock:InvokeModel` on the single model (§4), rotate on any exposure, and prefer a Cognito Identity Pool or a backend proxy over static keys.
- **Two keys are known to have been exposed and both must be rotated.** One was hardcoded in `services/openai.ts` and is in git history (`58f29ca`); the other is the current `.env` value, compiled into every `dist/` build produced so far.

**Data**
- Nominatim is rate-limited to ~1 req/sec and is hard-serialised in `http.ts`. It is **not** on the batch path — imported rows must already carry coordinates.
- Registries cap at 25 records over a ~1 mile radius. The cap is configurable (`setWellRecordLimit`) and truncation always reads "at least N", but no UI sets either.
- **BC's search area differs from the other four.** GWELLS has no radius parameter, so it is queried by bounding box — a square whose corners reach ~1.41 miles, roughly 27% more area. Recommended fix is to keep the bbox as the fetch and post-filter by haversine; not done, because it changes BC recall and deserves its own before/after.
- Registry coverage is five jurisdictions; **parcel** coverage is one (NY, 38 of 62 counties).
- Model confidence is an uncalibrated self-report, surfaced as evidence strength rather than probability.

**Functional**
- **Accuracy is not measured.** There is no ground truth and no number anywhere in the product. `data/validationSet.ts` is a synthetic fixture with no consumers; anything derived from it is invented. Establishing a real figure needs field-validated determinations, and per-detector precision and recall rather than a blended rate.
- **Vision findings are not attributed to a parcel.** A 640 px frame at residential lot sizes contains three to five properties, and the model is given no boundary. A tank between two houses is scored against whichever property is being assessed. This is the largest remaining correctness gap.
- **The duplex vault case is unhandled.** The prompt asks the model to count "distinct meters"; on a single sidewalk vault containing a row of registers it returns 1, and the multiple-meter rule does not fire. The class definition is pending client confirmation.
- Both vision SDKs bypass `services/http.ts`, so model calls are unthrottled and unretried by us. At batch scale this is the binding constraint.
- Building form (unit count, front doors, garage bays) is not used as a corroborating meter signal.
- `.xlsx` and URL imports refuse rather than importing (§1).
- Street View is unavailable unless `VITE_GOOGLE_MAPS_API_KEY` is set.
- Dataset import runs on the main thread at ~4–5× file size peak, capped at 50 MB.
- Backflow assemblies are implemented as a full fourth detection category but are **absent from the client's written five requirements** — scope is unconfirmed in both directions.
- Well status (`active` / `decommissioned` / `destroyed`) is carried and displayed but drives **no** risk logic; the status filter defaults to accept-all, pending a client decision.
- Header platform chrome (organisation, language, notifications, settings) is inert and disabled.

**Configuration**
- Buffers, accuracy classes, jurisdiction bindings, record limit and status filter are configurable in code, but there is no tenant override layer, no schema validation, and no config hash stored on a determination.

---

## 15. File index

| File | Lines | Responsibility |
|---|---:|---|
| `src/App.tsx` | 566 | Stage router, all state, all handlers |
| `src/index.css` | 5347 | Tokens, design system, print stylesheet |
| `src/main.tsx` | 12 | Root render |
| **types** | | |
| `types/assessment.ts` | 157 | Findings, reviews, decisions, reason codes |
| `types/dataSource.ts` | 136 | Dataset, rows, validation, row→record |
| `types/platform.ts` | 179 | Stages, property, CIS, consumption, queue |
| **data** | | |
| `data/demoData.ts` | 528 | Properties + CIS + billing, queue, KPIs, history |
| `data/demoAssessments.ts` | 277 | Five completed determinations |
| `data/demoDatasets.ts` | 215 | Four generated sample datasets |
| **services** | | |
| `services/wellDataset.ts` | 274 | Five registry providers |
| `services/exportAssessment.ts` | 111 | JSON + CSV export |
| `services/openai.ts` | 87 | Alternate vision provider |
| `services/geocode.ts` | 69 | Nominatim |
| **utils** | | |
| `utils/risk.ts` | 338 | Risk engine (8 factors + mitigations) |
| `utils/datasetImport.ts` | 325 | Parsing, mapping, validation |
| `utils/summary.ts` | 190 | Assessment narrative |
| `utils/reconcile.ts` | 111 | CIS vs imagery comparison |
| `utils/distance.ts` | 34 | Distance + relevance tiers |
| `utils/confidence.ts` | 30 | Confidence thresholds |
| **pages** | | |
| `pages/ReportPage.tsx` | 554 | Determination + customer notice |
| `pages/PropertyOverviewPage.tsx` | 540 | Record, CIS, billing, well lookup, imagery |
| `pages/AssessmentPage.tsx` | 369 | Summary, risk rail, five tabs |
| `pages/WorkQueuePage.tsx` | 307 | Prioritised worklist — landing page, nav "Dashboard" |
| `pages/AiProcessingPage.tsx` | 282 | Animated run screen |
| `pages/DashboardPage.tsx` | 260 | Programme dashboard — nav "Programme" |
| `pages/DataSourcesPage.tsx` | 209 | Import → validate → explore |
| **components — data sources** | | |
| `datasources/ImportDatasetPanel.tsx` | 340 | Three import methods |
| `datasources/PropertyExplorer.tsx` | 315 | GIS-style record browser |
| `datasources/DatasetValidationPanel.tsx` | 191 | Validation results |
| `datasources/DataSourceSummary.tsx` | 153 | Input provenance |
| **components — assessment** | | |
| `FindingCard.tsx` | 296 | One decision row per category: read-only finding, CIS strip, determination |
| `GlobalSearch.tsx` | 248 | Address / parcel / GPS overlay |
| `WellMatchPanel.tsx` | 180 | Registry results |
| `ReviewForm.tsx` | 144 | Review rail + grid |
| `ImageUpload.tsx` | 144 | Tagging, drag-drop, thumbnails |
| `AnnotatedImage.tsx` | 146 | Image evidence + detection panel |
| `ConsumptionPanel.tsx` | 116 | Billing history + auxiliary signal |
| `RiskPanel.tsx` | 119 | Gauge, factors, mitigations |
| `AssessmentHistoryPanel.tsx` | 71 | Timeline + table |
| `AiSummaryCard.tsx` | 46 | Narrative card |
| **components — layout & ui** | | |
| `layout/Sidebar.tsx` | 192 | Navigation |
| `layout/AppShell.tsx` | 67 | Shell + shortcut |
| `layout/WorkflowStepper.tsx` | 66 | Assessment spine, active-step hint only |
| `layout/PageHeader.tsx` | 41 | Title, subtitle, meta, actions |
| `ui/RiskGauge.tsx` | 67 | SVG arc gauge |
| `ui/StatCard.tsx` | 56 | KPI card |
| `ui/Sparkline.tsx` | 55 | Trend line |
| `ui/SectionCard.tsx` | 38 | Standard container |
| `ui/StatusBadge.tsx` | 38 | Status / risk badges |
| `Header.tsx` | 58 | Platform topbar. `.topmodule-stage` renders as plain muted text, not a filled pill — it is the sidebar's active-item label restated for when the sidebar collapses to a drawer, so it should read quietly rather than compete with it. |
| `Toast.tsx` + `ToastContext.ts` | 51 | Toast system |
| `StrengthMeter.tsx`, `BarRow.tsx`, `Pill.tsx`, `Tag.tsx`, `Notice.tsx` | 95 | Primitives |
| `KpiTile.tsx` | 27 | **Dead code** — no remaining imports. Left over from the removed KPI strips on Property Overview and Assessment Review (§8.3, §8.5); safe to delete. |

**Total: ~14,870 lines across 58 source files.**

