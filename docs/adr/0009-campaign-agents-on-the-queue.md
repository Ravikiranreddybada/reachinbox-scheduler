# 0009. Campaign agents run on our own queue

Status: accepted, 26 Dec 2026

## Context

The campaign agents are a small graph: research, plan, choose leads, write, review (with a way back to write), personalise, build. LangGraph is made for such graphs. We measured it on a Mac: importing it added about 138 MB of memory and 68 MB of packages. The server has 1 GB of memory and is already full. It would also need its own store for saved state.

## Decision

The graph is plain code in `services/campaignAgent`. Each agent is one function that returns its result and the next agent. One BullMQ job runs them, and an `AgentRun` row in PostgreSQL keeps the state after each one.

- One run works at a time per workspace (partial unique index).
- A saved step is never done again. A limit or a short failure at Google is tried again by the queue.
- The campaign and the end of the run are one transaction, so a run makes at most one campaign.
- The agents only make drafts. A person launches.

## Consequences

No new package, and runs survive restarts like all other work. If we need many graphs, or agents that choose their own tools, look at a library again.
