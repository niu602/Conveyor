# Devpost "Additional info" — text for the main agent to paste

Two optional fields on the Devpost submission. Written for a hackathon reviewer who
has minutes, not hours. Both blocks are ready to copy verbatim.

## 1. Tool / link field

```
@niuzisen/counter-kit — https://www.npmjs.com/package/@niuzisen/counter-kit
```

(The same code lives in this repository under `counter-kit/`:
https://github.com/niu602/Conveyor/tree/main/counter-kit)

## 2. Short description

```
Counter-kit is the transaction layer we built for the agentic web, extracted from two
live demo sites and published as a zero-dependency npm package. It gives an agent three
things any cross-site payment or delivery needs: a mandate that binds the exact terms
the visitor agreed to, idempotent writes with an honest unknown-outcome state (a retried
write never double-books), and signed receipts with key rotation that never invalidates
receipts already issued. A third party can integrate it in a few lines — npm install
@niuzisen/counter-kit, call checkMandate before sending the hand-over, confirmOutcome
for the write, signReceipt for the receipt — all pure functions over WebCrypto, no
framework and no server required. Apache-2.0 licensed.
```

## Notes for the main agent

- Both fields are optional on Devpost; both count toward "Potential impact" when filled.
- Field 1: paste the link exactly as given (npm package page is the canonical install
  surface; the repository URL is the same code for reviewers who prefer to read it).
- Field 2: pasted verbatim, no edits needed. It states what it is, how a third party
  integrates it in a few lines, and the license — nothing more.
