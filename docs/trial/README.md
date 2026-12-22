# MVP trial on dev

The trial checks whether the Brief agent gives a product owner a useful starting
point. It runs on platform dev, which holds **synthetic data only**
([ADR 0009](../decisions/0009-real-model-on-dev-for-synthetic-data.md)): every
request is written by you for this trial, and none contains client, company or
personal data. Dev sends drafts to Anthropic, so nothing real may go in.

## 1. Write five realistic requests

Don't copy or adapt past requests: write new ones. A good trial request is
realistic in **shape and problem** and invented in every detail.

- **Pick a kind of change you know well**, such as a new self-service form, a
  change to an approval flow, a report, or an integration between two systems.
  Cover a mix: at least one small change, one with several user groups, and one
  with a compliance angle (for example, consent under POPIA).
- **Invent everything specific.** Make up the organisation, team and system
  names, the people, the figures and the dates. Use obviously fictional names
  (for example "Acme Library Services"), never a real client, supplier,
  colleague or product.
- **Write it the way a requester would:** the problem, who has it, what they do
  today, what they want, any deadline or constraint, and how they'd know it
  worked. Half a page is plenty. Add stakeholder notes if you'd normally get
  them.
- **Leave some gaps**, as real requests do, so you can see whether the agent
  asks good open questions.

Before you create each request, check it:

- [ ] I wrote it myself for this trial.
- [ ] It names no real client, company, colleague, customer or system.
- [ ] It holds no personal data: no real names, emails, phone numbers or IDs.
- [ ] Its figures, dates and places are invented.

The platform asks you to confirm the same thing when you create a request: the
tick box "This request contains no client, company or personal data."

## 2. Run each request

For each of the five requests:

1. Switch dev on if it is paused (see the README), and sign in.
2. **New request:** paste the title, request and notes, tick the box, and
   create it. The Brief agent drafts within a minute or two; you get a Teams
   notice when the draft is ready.
3. **Rate the draft** before you change it. On the Initiative page, under
   **Agent runs**, choose "Useful starting point", "Partly useful" or "Not
   useful", and add a short comment if it helps. You can change your rating
   later; each change is recorded.
4. **Edit, submit and decide** as you would for real: answer the open
   questions, edit the documents (each save is a new version), submit the
   package, and request changes or approve. Approve when the
   readiness line next to **Submit for review** says "Ready for approval" and you
   agree with the documents. You don't need to answer every question: leftover questions,
   and the "For requirements analysis" list, go to Requirements analysis.
5. Note anything surprising in the rating comment.

## 3. Read the results

The **Trial** page (product owners and auditors) shows, per request:

- the rating;
- edits people made before approval;
- rounds of changes;
- time from request to approval;
- tokens and cost.

At the top it shows how many rated requests were a useful starting point.

## 4. What "pass" means

The trial passes when the product owner rates **at least 3 of the 5 drafts
"Useful starting point"** (core-design §12, acceptance). "Partly useful" doesn't
count towards the 3, but its comments still guide the next template version.

Alongside the ratings, look at:

- whether edits and rounds of changes fall as you go;
- whether cost per request stays in line with the README estimate.

A trial with real (non-synthetic) requests waits for the production
environment and security sign-off.
