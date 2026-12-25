# New project source file — agent template

Copy this file into a cloud coding agent's prompt, fill in the inputs, and give the agent access to the repository. The agent's deliverable is a **project fact file** at `resume/source/projects/<project-slug>.md`, using the output format below. It is source material for future resume tailoring, not a finished resume.

## Inputs to give the agent

- Project name and short description: `<name and purpose>`
- GitHub repository URL: `<URL>`
- Local repository path, if available: `<path or none>`
- Deployed application URL(s), if any: `<URL and environment, or none>`
- API/docs/demo/video links, if any: `<URLs or none>`
- My role and dates, if relevant: `<personal project / employer, role, dates>`
- Areas I want emphasized: `<e.g., backend, AI/ML, full-stack>`
- Specific claims or metrics to check: `<optional; treat as leads, not verified facts>`

## Instructions to the agent

1. Read `resume/AGENTS.md`, `resume/about-me.md`, `resume/main/ai-ml.json`, and the existing `resume/source/projects/*.md` to understand the profile and style. Follow any applicable instructions in the project repository. This task creates a source file; do not build a DOCX/PDF or change the canonical resume.
2. Inspect the **whole relevant codebase**, including application code, tests, CI, infrastructure, migrations, docs, and deployment configuration. List the branch/commit actually reviewed. Inspect other relevant accessible branches when work is split across them. Do not infer that a branch, feature flag, or deployment configuration proves a feature is live.
3. Cross-check README and marketing claims against code, tests, logs, benchmark scripts and outputs. Distinguish implemented, tested, deployed, and merely planned work. If a claim is based only on owner-provided information or docs, label its evidence accurately. Do not run costly or destructive commands just to obtain a metric.
4. Open each supplied public URL and record the check date, observed result, and limitation (for example, auth required, cold start, test data, or unavailable). If browsing or network access is unavailable, say **not independently verified**. Never invent a live demo URL. Distinguish the frontend URL from an API, staging service, or local app.
5. For every number, record its meaning, measurement conditions, data source, date, and exact evidence location. Label synthetic, local, mocked, estimated, projected, and production measurements correctly. State baselines and sample sizes where relevant. Do not turn an architecture target into actual traffic or a test result into customer usage.
6. Write only claims supported by the evidence. Use precise verbs and name the actual contribution. Never fabricate skills, scale, users, revenue, accuracy, latency, security guarantees, or deployment status. Do not put secrets, tokens, private customer data, or personal credentials in the file.
7. Produce a concise but detailed Markdown fact file with the sections below. Include three strong resume bullet **topics** plus optional alternatives. Each bullet must be factually defensible and suitable for later condensation to the 180–300 character limit in `resume/AGENTS.md`. Give an evidence reference for each bullet. Keep useful technical detail in the surrounding notes instead of stuffing it all into the bullets.
8. Save the new file as `resume/source/projects/<project-slug>.md`. Do not overwrite an existing project file or edit `resume/main/`, `resume/AGENTS.md`, or other project files. In your final response, give the file path, reviewed commit/branches, URL-check results, and any claims that need my confirmation. A new project file does not automatically replace one of the two personal-project slots in the fixed resume layout.

## Required output format for `<project-slug>.md`

```md
# <Project name> — <specific one-line description>

**Project sub-header:** <short resume-ready name and purpose>
**Repository:** <GitHub URL>
**Reviewed source:** <local path or remote URL; commit hash; branches; review date>
**Resume links:** GitHub <URL> · Live Demo <verified URL, or "none verified">
**Other links:** <API/docs/demo/video URLs and what each represents, or "none">
**Project status:** <implemented / tested / deployed status, with scope and date>

**Tech stack line (select for the role):** <only technologies actually used in this project>

## What the project does

<2–4 sentences explaining users, core workflow, main components and outcome.>

## Resume bullet pool — three core topics

### 1. <most valuable engineering or product outcome> `[role tags]`

<Action + implementation + defensible result or scale.>

Evidence: <file paths with symbols or line references, tests, benchmark outputs, or docs; clarify what each proves.>

### 2. <second distinct topic> `[role tags]`

<Action + implementation + defensible result or scale.>

Evidence: <specific references.>

### 3. <third distinct topic> `[role tags]`

<Action + implementation + defensible result or scale.>

Evidence: <specific references.>

## Optional alternatives and role guidance

<Other proven work worth using for specific roles. State which of the three topics to emphasize for backend, AI/ML, full-stack, platform, or another relevant role. Do not invent fit.>

## Evidence map

| Claim or feature | Evidence                                    | What was verified | Limit                          |
| ---------------- | ------------------------------------------- | ----------------- | ------------------------------ |
| <claim>          | <branch/commit + path, test, or public URL> | <observed fact>   | <what this does not establish> |

## Metrics and measurement conditions

| Metric                                         | Value         | Method and sample                                         | Environment/date | Evidence      |
| ---------------------------------------------- | ------------- | --------------------------------------------------------- | ---------------- | ------------- |
| <metric, or "No verified quantitative metric"> | <exact value> | <baseline, sample size, synthetic/local/production label> | <where and when> | <path or URL> |

## Link and deployment checks

- GitHub: <URL; accessibility and date checked>
- Live demo: <URL or none; HTTP/UI observation, date and limitations>
- Other endpoints: <URL or none; observation, date and limitations>
- Deployment evidence: <what proves the deployed version; otherwise say version not established>

## Key ATS keywords supported

<Only terms directly supported by this project; separate with ·.>

## Accuracy and wording boundaries

- <Claims future resume agents must phrase carefully, such as projected scale or local-only benchmark.>
- <Known gaps, unverified claims, and features present only in a branch or plan.>

## Parked details

<Proven but lower-priority details that might matter for a specialized role.>
```

If a section has no evidence, write `None verified` and explain the gap. Do not fill placeholders with guesses.
