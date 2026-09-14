# Technical competence as an observable hypothesis

If implementation becomes increasingly generated, can we evaluate technical competence through problem framing, decomposition, contracts, testing, system reasoning and debugging instead?

Semantic Studio exposes artifacts that might support such an evaluation. It does not demonstrate that these artifacts reliably measure competence.

| Artifact | Candidate competence signal | Observation to investigate |
|---|---|---|
| Block decomposition | Abstraction and problem framing | Does the decomposition capture domain distinctions and responsibilities? |
| Input/output contracts | Interface design | Are invalid states excluded and assumptions explicit? |
| Constraints | Domain and failure reasoning | Are critical invariants independently stated and enforced? |
| Evaluation suite | Definition of correctness | Do cases cover boundaries, precedence and failure paths? |
| Graph structure | Systems reasoning | Are dependencies, alternatives and effects understood? |
| Semantic change | Judgment | Is the intended behavioral change narrow and its risk explained? |
| Debugging trace | Causal reasoning | Can the participant identify the values and rules causing a failure? |
| Generated-code inspection | Technical depth | Can the participant explain runtime details and detect abstraction leaks? |

## Proposed future study

Give participants matched rule-oriented tasks in Semantic Studio and ordinary TypeScript, counterbalance order, and preserve equivalent fixtures. Include deliberate failures, incomplete specifications and requirements changes. Collect artifacts, explanations, failed hypotheses, repairs and time-to-correctness; do not reduce quality to speed.

Independent raters could use an explicit rubric for boundary coverage, causal explanations, contract assumptions and change-risk reasoning. Test inter-rater agreement and compare against established assessments. Separate domain familiarity, tool familiarity, programming experience and accessibility needs. Obtain informed consent and avoid employment or educational decisions based on an unvalidated prototype measure.

A good score might reflect tool coaching or task familiarity rather than transferable competence. A poor score might reflect unfamiliar notation rather than weak engineering ability. Large tasks, debugging unfamiliar systems and delayed-transfer tasks would be needed before generalizing. The current five benchmarks validate expressive correctness on fixtures, not this competence hypothesis.
