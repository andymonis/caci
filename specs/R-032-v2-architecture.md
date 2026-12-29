# V2 Architecture: One Project, Separate Services — Requirement for the Future

**ID:** R-032. **Status: a future requirement, recorded 2026-12-26. Not planned and not confirmed; nothing here changes the work in hand.** D1 to D7 and D16 to D19 are the owner's (2026-12-26); D8 to D15 and D20 are proposed, for the owner to settle before any planning. It is a restructure, **not a rewrite from scratch**.

## Why

V1 is exploratory: it found out what CaCi should do. V2 should be easier to understand, let each part be worked on cleanly, and be able to grow to several pods without being redesigned.

## Decisions

| ID | Decision | Reason |
|----|----------|--------|
| D1 | **Owner: restructure, do not redevelop from scratch.** | The rules and tests of V1 are what was learnt. |
| D2 | **Owner: responsibility is divided into logical services, in the style of AWS:** API, domain services, database, storage, comms, authentication and so on, each with one job. | Understandable, and each can be worked on alone. |
| D3 | **Owner: the Brain is a domain service with a clean API.** | It is the heart of CaCi and should not know about web pages, passwords or emails. |
| D4 | **Owner: the API layer is the front door:** security at the edge, denial-of-service protection and so on. | One guarded way in. |
| D5 | **Owner: Authentication does identity and access**, by role and by attribute (RBAC and ABAC). **Comms does email, SMS and other messages.** | Rules and channels each live in one place. |
| D6 | **Owner: a modular monolith.** One project, first deployed as one Node instance holding everything, and able to be separated into several Node services as load grows. | Simple now, without closing the door. |
| D7 | **Owner: everything that crosses a boundary goes through an API.** No service reaches into another's code or data. | This is what makes separating possible. |
| D8 | **"API" between services means a typed contract, not HTTP, while they share a process.** A contract is asynchronous, takes and returns plain data that could be sent as JSON, names its errors, and carries who is asking and a request id. When a service moves out, an HTTP client with the same contract takes its place and callers do not change. | HTTP inside one process adds delay and failures for nothing; a contract without these rules cannot be moved later. |
| D9 | **Each service owns its data.** No shared tables, foreign keys, triggers or transactions across services, even while they share one database server. | Shared tables are the usual reason a monolith cannot be split. |
| D10 | **What must follow in other services is told by events** ("user deleted", "circle deleted"), kept in an outbox with the change and safe to receive twice. | Replaces today's database triggers across components. |
| D11 | **Instances hold no state that matters.** Anything one request leaves for the next is in a store. | Any pod can answer any request. |
| D12 | **Access is decided by one policy and enforced where the data is.** Authentication says who the person is and owns the policy; the Brain applies it to its own facts, below its queries, as R-030 D15 does now. | Filtering facts after they leave the Brain would leak through counts and paging. |
| D13 | **Large-scale denial-of-service protection belongs in front of the application** (a CDN, WAF or load balancer). The API layer does what needs CaCi's knowledge: limits per person and per route, sizes, strict input. | A flood must be stopped before it reaches Node. |
| D14 | **Move one service at a time, with V1's tests passing throughout**, starting with the boundaries most tangled today. | No long period with nothing working. |
| D15 | **Separate a service only for a measured reason** (load, security, or a different release pace). | Every split adds operating cost for a very small team. |
| D16 | **Owner: AWS is a style, not the target.** The platform can stay on Node or move to cloud services; Node is preferred, as **development stays local**. | Keeps the option without paying for it. |
| D17 | **Owner: the Pi stays supported for now**, while CaCi is being explored. | It is essentially free. |
| D18 | **Owner: allow for growth, do not build for it.** There are no users today. The likely first home is a hosted service such as Railway. | Not boxed into a corner. |
| D19 | **Owner: Circles is its own service.** It manages people, roles, permissions and views, and a brain is an integral part of a circle. | There is a lot to manage. |
| D20 | **Every brain belongs to a circle, and a personal brain is a special circle of one** (the owner's idea, 2026-12-26, to be settled; see below). | One set of rules in place of two. |

## The services (proposed)

| Service | Its job | From V1 |
|---------|---------|---------|
| **API** (front door) | HTTP and MCP, sessions checked, limits, strict input, routing. No business rules | `src/api`, `src/agent` |
| **Authentication** | Accounts, sign-in, recovery, sessions, agent tokens, the access policy | `src/users`, the policy in `src/scopes` |
| **Circles** | Circles, members and roles, invitations, join links, entries, editions | `src/circles`, `src/sharing` |
| **Brain** | Filing, facts and types, retrieval, answers, checks, resolutions, the change log | `src/caci`, `src/app`, `src/graph_store`, `src/ledger`, `src/resolutions` |
| **Model gateway** | The only way to a language model: controls, guards, provider, cost and usage | `src/llm`, `src/usage` |
| **Payments** | The payment ledger (its own spec, Backlog) | New |
| **Comms** | Email, SMS and other channels; templates, consent, delivery and retries | New |
| **Platform** (libraries, not a service) | Database access, file storage, events, jobs, settings, logs | `src/sqlite`, parts of `src/service` |

```mermaid
flowchart TB
  edge[CDN, WAF, load balancer] --> api[API: the front door]
  web[Web apps] --> edge
  agents[Agents, MCP] --> edge
  api --> auth[Authentication]
  api --> circles[Circles]
  api --> brain[Brain]
  api --> pay[Payments]
  brain --> circles
  brain --> gw[Model gateway] --> llm[(Language model)]
  auth & circles & brain & pay -. events .-> comms[Comms]
```

Each service has its own data. The dotted lines are events.

## Where V1 stands (from the code, 2026-12-26)

**Already there:** separate components used through their public entry points, checked by `src/boundary.test.ts`; storage behind ports with conformance suites; the graph store apart from everything else; one place that assembles it all (`src/service/`).

**What stands in the way of several pods:**

1. **SQLite files on one machine.** Pods cannot safely share them; a networked database such as PostgreSQL is needed, behind the existing ports. One hosted instance can still use SQLite if the host gives it a lasting disk.
2. **One `users.db` holds accounts, sessions, circles, the change log, usage and resolutions**, tied by foreign keys and triggers (deleting a user or circle clears the others). D9 and D10 undo this.
3. **State in memory:** proposals waiting for approval (`src/app/pending.ts`, `src/caci/controller.ts`) and the hourly limits. A second pod would not know a preview the first one made.
4. **Daily jobs run on a timer inside the process**, so each pod would run them.
5. **`src/caci/controller.ts` is about 1,400 lines** and joins the Brain to users, circles, usage and the change log directly.

## Requirements

| ID | Requirement |
|----|-------------|
| V2-01 | Each service has one public contract that meets D8; the build fails if code goes round it, or if a contract passes something that cannot be sent as JSON. |
| V2-02 | Each service has its own schema and migrations; a test fails if one reads or refers to another's tables. |
| V2-03 | The same code runs as one Node process, or as several, by configuration alone. |
| V2-04 | Two instances behind a load balancer behave as one: a preview made on one can be approved on the other, limits are shared, and a daily job runs once. |
| V2-05 | Every request carries an id through every service and log line; no log holds a note's words. |
| V2-06 | V1's access rules (R-009, R-030) hold unchanged, tested on every path. |
| V2-07 | V1's data can be moved across, with a check that nothing was lost. |

## Acceptance (when it is built)

- **V2-AC-01** The whole test suite passes with every service in one process, and again with at least one (the model gateway is the simplest) running as its own.
- **V2-AC-02** Two instances pass the end-to-end journeys with requests sent to either at random.
- **V2-AC-03** Stopping Comms stops no note being filed or question answered; its messages are sent when it returns.

## Not included

Microservices from the start; building for loads nobody has measured; settling on a host; the screens (redesigned separately); reminders decided by CaCi. **Comms delivers what a service or an agent asks for; it does not decide what deserves attention** (owner, 2026-11-06: the brain is not a reminder engine).

## Who decides what about access

Three services touch access, so each has one part:

- **Authentication** says who is asking, and holds the policy (which role and which attributes allow what).
- **Circles** holds the facts the policy needs: who is a member, with which role, linked to which entry, and how the circle is seen (`shared` or `individual`). It would also hold the register of names and the circle's key ([R-033](R-033-hiding-names.md)).
- **The Brain** applies the answer to its own facts, below its queries (D12).

## A personal brain as a circle of one (D20)

Today "personal" and "circle" are two kinds of brain, told apart throughout the server and the web app. As a circle with one owner, a personal brain would use the same rules for filing, types, Done, the change log and access, and would gain what only circles have now, such as things that repeat (R-029 D14 left personal brains out). What must stay special:

1. **It can never be shared.** Nobody can be invited, no join link made, no owner added or changed: refused in code, not only missing from the screen. One wrong invitation would show someone every private thought. To share something, make a circle.
2. **It is made with the account and goes with it.** It cannot be left, deleted or handed over by itself.
3. **It is shown as "My own notes"**, not in the list of circles.
4. **"Not for me" in it** deletes the fact today (R-025 D6). Whether it should hide, as in a circle, is to be settled then.

It needs a migration of existing personal brains, so it belongs in V2 and not before.

## Keeping the options open (D16 to D18)

- **One long-running Node process in a container** is the unit of deployment: the same on a laptop, the Pi and a host such as Railway. Nothing depends on one provider's own services except behind a port.
- **Two database adapters:** SQLite (local development, the Pi) and PostgreSQL (hosted). The conformance suites run on both. This costs some work on every schema change, for as long as the Pi is supported.
- **Hosts that run short-lived functions** (as Next.js sites often are) suit the screens better than this service, which has daily jobs, state in memory (until D11) and model calls of up to a minute. Next.js itself is a web framework, not a host.
- **To check when choosing a host:** whether a disk can be attached and still allow several instances, database backups, the region the data is kept in, and the cost at rest.

## Questions for later

1. **D20:** is a personal brain a circle of one, with the four limits above?
2. **What would make the first hosted release worth doing** (how many people, whose data)? The release gates apply before it.

## When

After types (R-031) and the payment ledger, so that the Brain's contract is drawn round settled rules. Until then new work should not make it harder: **no new cross-component triggers, and no new state held in memory between requests.** The release gates in `STATE.md` apply before any wider use, whatever the architecture.
