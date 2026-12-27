# Future work

The prototype shows the loop works end to end: edit how the company behaves, replay the change
against history, read the diff, deploy, and only then look at the generated software. It shows
that on synthetic data, for one domain, with one person at the keyboard.

This is what it would take to run it for real inside a company, roughly in the order it would
have to happen. Most of it follows directly from [`LIMITATIONS.md`](../LIMITATIONS.md); this
document is the same list read as a plan instead of a disclaimer.

## 1. Real data first

Everything else depends on this. Until the simulator runs against a real operation's history,
every result here is a statement about a model of freight, not about freight.

- **Get one dataset.** The CSV adapter and the data contract already exist, and
  [`DATA_HANDLING.md`](../DATA_HANDLING.md) spells out the ask: 12–18 months of closed shipments
  on a few lanes, identifiers hashed, no names or free text. One forwarder saying yes turns the
  project from a coherence argument into an empirical one.
- **Size the holdout for power before looking at anything.** The current holdout is 296
  shipments over two months, which is enough to grade two of the seven metrics and not the rest.
  The next dataset should fix the split up front from a power calculation, not after seeing
  results.
- **Handle the signals a real feed won't have.** The synthetic world knows the true export
  clearance time, which is what separates recoverable from irrecoverable document lateness. Real
  data won't. Analyses that depend on it need to degrade visibly rather than substitute a proxy.
- **Test against a world that changes.** The generator has no regime shifts, so forecast grading
  can only measure sampling noise, not drift. Either add a disruption to the synthetic world or
  pick a real period that spans one (a port strike, a carrier alliance change).

## 2. Connecting to real systems

- **Read-only connectors before anything that writes.** CargoWise, the customs broker EDI and the
  terminal appointment system are names in a graph today. Reading from them is low-risk; writing
  to them should sit behind tier-2 approval with a named owner, the same way policy changes do.
- **Real observations for the Improvement Queue.** The queue currently runs on five hand-written
  fixtures. In production it would read override telemetry from the operational systems: counts
  of who overrode which threshold, how often, in what window. The observation schema already
  can't hold names or prose, so the privacy posture carries over as-is.
- **Concurrency and partial failure.** Real operations have retries, timeouts, documents that
  arrive in pieces, events out of order, and systems that disagree. The graph model is currently
  acyclic and single-token. Adding loops and parallel branches means re-deriving the determinism
  argument, which is the property the whole simulator rests on.
- **Scale.** Replay is tested to 2,000 shipments at about 20 ms. A mid-size forwarder has
  millions of shipment records. Keeping replay interactive at that size probably means
  incremental replay (only re-running shipments whose path could change) plus stratified
  sampling with stated error bars.

## 3. Many users, real governance

- **Identity and roles.** There is no auth today, by design. An enterprise version needs users,
  roles, and named owners, so that "tier 2: approval + named owner" names an actual person.
  Versions are already append-only; they need an author identity attached.
- **Persistent, shared state.** Sessions are in-memory on a single machine. Shared graphs,
  collaborative review, and surviving a redeploy all need a real store.
- **Review throughput is the next bottleneck.** Anything that makes proposals cheaper (the
  queue, natural-language editing, voice input) multiplies the approval load. The release valve
  is tier 0, meaning changes inside a declared safe range that deploy automatically. But tier 0
  only exists where someone has declared that range, so writing envelopes becomes real work that
  needs tooling of its own.
- **Accessibility.** The UI has only been checked in one browser at desktop width. Keyboard
  navigation, screen readers, and small screens need a proper pass.

## 4. Formalization

- **Cedar as the enforcement path.** Policies are rendered to Cedar and checked against the real
  engine, but the interpreter still enforces them itself. Moving enforcement to Cedar would need
  decimal comparisons (currently refused rather than approximated) and a type check to close the
  one known divergence, where Python treats `1 == True` as true and Cedar doesn't.
- **Fuller FEEL coverage.** The FEEL rendering agrees with a real S-FEEL engine on every tested
  case, but identifier resolution isn't checked because that engine's variable binding doesn't
  support ad hoc evaluation. Running against the OMG DMN conformance suite would be the stronger
  check.

## 5. The model-assisted parts

- **Measure whether `/interpret` is actually useful.** The live path is wired and tested against
  a mocked client. Whether a real model turns an operations manager's request into the right
  patch is untested. That needs an evaluation set: real phrasings from ops staff, the patch an
  expert would write for each, and a score.
- **Drafting intent graphs.** The hard problem the prototype sets aside is turning a vague
  operational goal into a checkable specification. The first practical step is drafting: an
  expert talks through how they handle a late shipment, and a model produces a candidate graph.
  The draft enters the same simulate, diff, approve funnel as any other change, since nothing in
  the architecture trusts its inputs.

## 6. Voice and wearable input

A question worth recording: if a dictation tool like Wispr Flow, or wearable input devices, were
wired into this, would it change what's feasible?

**It wouldn't help the edit loop much.** The headline change in the demo is three numbers.
Moving a threshold from 0.7 to 0.55 takes four keystrokes, and `/interpret` already accepts plain
English. Faster input doesn't speed up an edit that's already small.

**Where it would matter is capturing the reason behind a decision.** The rejection mechanism can
turn "the origin desk has no overnight staff" into a permanent policy the diff engine enforces,
and it's the only field in the system that accepts free text. It's starved in practice: people
override a threshold at 2 a.m. and the reason stays in their head or in a chat thread. Capturing
that sentence at the moment of the decision is the part voice input is actually good at, and
it's information you can't derive from telemetry. Watching a system tells you a threshold was
overridden 23 times. It never tells you why.

**It would also make authoring cheaper.** Talking through an operation for forty minutes and
getting a draft graph is a very different cost from writing one by hand. The drafts still have
to be verified, so the bottleneck moves to review throughput and to declaring safe ranges
(section 3).

**It collides with the privacy design.** Observations are built so they can't hold a sentence.
Ambient speech is sentences, often about people. Making the two work together would mean
on-device transcription and on-device extraction into structured fields, keeping neither the
audio nor the transcript. That's feasible, but it's a new threat model, not a feature added on
top.

**Readiness differs a lot across the category.** Dictation ships today and works well. Wearable
neural input is earlier: published wristband research decodes gestures and handwriting reliably,
while silent speech is still a research problem. Plans built on voice are realistic now. Plans
that depend on subvocal input are not yet.

**The bigger, different bet** would be deriving the intent graph from observing operations, with
no one writing it at all. That's solving intent formalization by observation instead of by
specification, and it's a research program rather than an integration.

One useful property either way: adding an input method shouldn't require changing the
architecture, because every input already goes through the same patch, simulate, diff, approve
path. If a new modality forced a redesign, that would be evidence the representation wasn't the
durable part after all.

## 7. Running the demo

- **Continuous deployment.** Deploys are manual today. Running the test suite in CI and
  deploying on green would keep the live demo matched to the repository.
- **Uptime monitoring.** The demo scales to zero, which keeps it close to free, but nothing
  alerts anyone when it stops responding. A simple external health check against `/api/health`
  would catch that.
