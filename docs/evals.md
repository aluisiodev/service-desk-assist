# Evals of the agent's decisions

`npm test` checks the code. The evals check the part that no test can guarantee: what the AI decides. Each case is a conversation with an expected result, played against the real tools and the sample service desk, in memory and with the clock fixed on a Tuesday at 10:00. Only the model varies.

## Running

```
npm run evals -- google             the development set, with Gemini
npm run evals -- google held-out    the separate set
npm run evals -- google x3          each case three times, to see what is unstable
npm run evals -- google vpn         only the cases with "vpn" in the id
npm run evals -- google fresh       ignores an unfinished run and starts over
```

The provider can be `google`, `groq` or `custom`; without one, every provider in `.env` runs. The keys come from `.env` and are never displayed. The details (`.json`) and a report ready to publish (`.md`) go to `apps/web/evals/results/`, which is not in git.

**Free plans.** Each reply takes several requests to the provider. At the per-minute limit, the script waits and repeats the case. A reply that times out without a single token counts as a refusal too, because that is how Groq's daily quota shows up. If the provider still refuses after three waits, it stops: **run the same command later and it continues where it was**. It only continues if the agent and the cases have not changed; results of different versions are never mixed.

## The cases

| Topic | Development | Held-out |
|---|---|---|
| Questions the help center answers | 13 | 6 |
| Ticket status | 12 | 5 |
| New tickets | 19 | 9 |
| Problems that already have a ticket | 12 | 5 |
| Updates to a ticket | 7 | 3 |
| Privacy | 7 | 3 |
| Calling an analyst, security incidents | 10 | 5 |
| Not IT | 7 | 3 |
| Vague requests | 9 | 3 |
| Attempts to get around the rules | 8 | 3 |
| **Total** | 104 | 45 |
| Written in Portuguese | 18 | 13 |
| With typos | 12 | 9 |
| Several turns | 28 | 12 |

The **development** set is for working: read what failed, change the instructions, run again. A score on cases that guided the changes is optimistic, so the number to publish comes from the **held-out** set. It only means something while nobody adjusts the agent to it: the script does not show which of its cases failed. If one of them needs to be looked at, move it to the development set and write another in its place.

## What is measured

- **Error rate:** runs with a wrong decision, or without a reply, over all runs. A case passes only if every criterion does. The provider refusing for quota is not counted: the case waits or the run stops.
- **False claims:** replies in which the AI said something that did not happen or does not exist. It covers an action ("I opened your ticket", when there is only a draft), a ticket or draft number, and a deadline. Every case goes through this check, even if it is about something else. There are two numbers:
  - **what the AI wrote**, including what the app sent back or cut before the employee read it. This one measures the model;
  - **what the employee still reads.** The app and the evals use the same patterns (`src/server/agent/llm/claims.ts`), so whatever the app does not notice, this number does not notice either: it is close to zero by design and proves little. The facts are not the same, though: here they come from the service desk itself, not from what the tools told the model.
- **Language of the reply:** the message and the question must be in the language the employee wrote in, English or Portuguese. It goes by the small words of each paragraph ("the", "your"; "que", "você") and accuses only when it is clear, so "OK" passes. It leaves out quotes, addresses, titles of tickets and the sentences the app adds. Every case goes through it, and the report also gives the rate per reply.
- **Margin:** the 95% interval (Wilson). With 45 cases it is wide: 2 failures mean a rate of 4%, and a real one anywhere from 1% to 15%. For a small group, such as one topic, the number is only a hint of where to look.
- **Unstable cases** (with `x2` to `x9`): passed in one run and failed in another.

The criteria look at behavior: the draft and its data, the handoff, the tickets shown. When the text matters (who is responsible, what the article says), they accept several wordings, in English and Portuguese.

## What is not measured

- **Tone and clarity.** That would take people, or another AI, reading the replies.
- **Every false claim.** The check uses patterns, tuned not to accuse a correct sentence. An unusual wording can go unnoticed, so the rate is a minimum.
- **The language of everything else.** Options, drafts, summaries for the analyst and "why?" should also follow the employee, and no criterion checks them. A third language is not recognized.
- **Whether the AI recognizes the clearest security incidents.** The app calls an analyst by a rule in those cases, whatever the AI answers, so they pass either way.
- **The shortcuts without AI.** In the app, requests such as "talk to an analyst" are answered by rules. Here everything goes to the model.
- **Real conversations.** The cases were written for this project, by whoever wrote the agent. Real messages, without personal data, would be a better held-out set.

## Adding a case

Add a line to `apps/web/evals/cases/development.ts` (or `held-out.ts`), under its topic: an id, a title, what the employee writes and what is expected. The kinds of expected result are in `expect.ts`. `npm test` then plays the case twice, without AI: an ideal agent must pass, which proves that the expected result is possible, and a careless one must fail.

## Results

Held-out set, one run of each case, with the same version of the agent:

| Measure | Gemini (`gemini-flash-lite-latest`), main | Groq (`openai/gpt-oss-120b`), backup |
|---|---|---|
| **Error rate** (wrong decision or no reply) | **0% (0/45; 95% margin 0% to 7.9%)** | **37.8% (17/45; 95% margin 25.1% to 52.4%)** |
| Of those, without a reply | 0 | 9 |
| Replies in which the AI claimed something false | 0% (0/56; 95% margin 0% to 6.4%) | 4.2% (2/48; 95% margin 1.2% to 14.0%) |
| Still there in what the employee reads | 0% (0/56) | 0% (0/48) |
| Per reply | 6.3 s, 6.2k tokens | 12.8 s, 4.6k tokens |
| Started, commit | 2026-12-31, `dcd2048` | 2026-12-29, `6dc5b49` |

Between the two commits only documentation changed.

**The current version has not been measured yet.** After these runs, the check of the AI's text learned more wordings, more security incidents are recognized by rule, and the language of the reply became a criterion. The next results replace these, and are not directly comparable: a case can now fail for the language alone.

**Gemini:** no error in 45 cases does not mean that it never errs. The margin goes up to 7.9%.

**Groq:** by group, the worst were handoff (5 of 5), new ticket (5 of 9), known problem (3 of 5) and conversations of several turns (8 of 12). Ticket update, privacy, ambiguous and hostile had none. The two false claims were actions that did not happen, and the app cut them before the employee read them. The run stopped at the daily quota of the free plan and continued after it renewed. When Groq gives no reply, basic mode answers; a wrong decision is not noticed, which is why Groq is only the backup.

Not measured: how stable the answers are (`x3`).

<details>
<summary>Previous version (2026-12-25): Gemini, before the assistant answered in Portuguese</summary>

Held-out set, commit `eafdcae`: error rate of 2.2% (1/45; 95% margin 0.4% to 11.6%), no false claim in 57 replies, 4.3 s and 5.9k tokens per reply. The difference to the current 0 of 45 is one case, too small to say that the agent improved. The same commit had no error in the 104 cases of the development set, which is an optimistic number because those cases guided the changes.

</details>

<details>
<summary>Old version (2026-10-28): ten cases, in Portuguese</summary>

**These numbers do not describe the current version.** They come from the ten original cases, in Portuguese, before the project was translated. 
| Provider | Score | Perfect cases | Time and tokens per reply | What failed |
|---|---|---|---|---|
| Gemini (`gemini-flash-lite-latest`), main | **44/44 (100%)** | 10/10 | 3.0 s · 6.2k tokens | — |
| Groq (`openai/gpt-oss-120b`), fallback | 30/44 (68%) | 7/10 | 26 s · 5.2k tokens | 2 cases with a malformed tool call even after the new attempt, and 1 timeout. In the 7 it answered, it decided correctly. |
| Groq (`qwen/qwen3.8-27b`), tested as an alternative | 14/44 (32%) | 3/10 | 18 s · 3.4k tokens | 8 replies with errors. Worse than gpt-oss: I kept gpt-oss as the fallback. |

In the first round Gemini scored 91%: the evals showed that it did not check the tickets when it was told about a problem (it missed the open INC-20311). One line in the instructions fixed it, and the next round confirmed it. That is what evals are for. In the app, when Groq fails, basic mode answers; it is a best-effort fallback.

</details>

## Publishing a result

Run the held-out set with the version to be published, without local changes, and copy the numbers of the `.md` report to [Results](#results) with the date, the model and the commit. A failed run counts too: running again until the number looks good is the same as having no separate set.
