# How the agent decides

The agent is a **Mastra** `Agent` with 7 tools. The model chooses which ones to use; the tools apply the service desk rules in code:

| Tool | What it does | Rule applied in code |
|---|---|---|
| `list_tickets` / `get_ticket` | The employee's tickets, with the deadline | Privacy: the id comes from the session; someone else's ticket = "not found" |
| `search_help_center` | Relevant articles | — |
| `draft_ticket` | Builds the **draft** of a new ticket | Priority and deadline calculated by code from facts (impact, blocks work, workaround, commitment today, security incident); **refuses a duplicate** of an open ticket, unless the employee saw that ticket and said it is another problem; suggests reopening one resolved ≤ 7 days ago |
| `draft_ticket_update` | Draft to add information or reopen | Only adds to an open ticket; only reopens one resolved up to 7 days ago |
| `transfer_to_analyst` | Transfers with a summary of the case | N2 for critical, overdue and security incidents, N1 for the rest. "Critical" and "overdue" are checked against the facts and the tickets, so the AI cannot jump the queue by choosing a reason |
| `reply` | Final reply + decision record | Cards built only with data the tools returned; the text goes through the check below |

Flow of a message:

```
message ─▶ shortcut without AI? ──yes──▶ rules (asking for an analyst, "yes, open it", choosing a ticket)
                 │no
                 ▼
         Gemini ──failed──▶ Groq ──failed──▶ basic mode (rules)
                 │
                 ▼
   tools (service desk rules) ─▶ reply ─▶ post-reply rules ─▶ chat
```

**The AI never creates a ticket or comments on one.** It only builds drafts; what writes to the service desk is the code, when the employee clicks **Confirm** (or answers "yes, open it" right after the draft), using the conversation and the draft number as the idempotency key: a double click or a retry after an outage never duplicates it. If the app stops between the confirmation and the reply, it finishes the job by itself a few minutes after coming back. Duplicates are checked again at that moment: if a similar ticket was opened in the meantime, the employee sees it and decides. A handoff the AI requests can move a ticket to another support group.

**The text of the AI is checked before the employee reads it.** If it says that something was done and nothing was ("I opened your ticket" or "Ticket opened!", when there is only a draft; "your password was reset", which it cannot do; "an analyst is already on it", when none was called and none has a ticket of the employee), or gives a ticket number or a deadline that no tool, card or instruction gave, the reply goes back to the model once, with what is wrong. If it insists, those sentences are cut; if nothing is left, the next AI or basic mode answers. All of it shows up under "why?". The check uses patterns, in English and Portuguese, so an unusual wording can still get through.

Rules applied after the reply, even if the model forgets:

- a message with clear signs of a **security incident** (a password typed into a fake page or given to a scammer, a stolen laptop, ransomware), in English or Portuguese → transfers to N2 with the deadline of critical cases and a safe first step for the employee. A question about one ("how do I know if my account was hacked?") does not: it is answered, with "Talk to an analyst" one click away. Basic mode does the same;
- a ticket shown as **overdue** → offers "Talk to an analyst";
- **confidence below 35%** with no other action → transfers to an analyst (reason "agent not confident enough");
- a confirmed **critical** ticket → transfers straight to N2. If an analyst already has the conversation, they keep it and only the ticket goes to N2.

## Visibility of the decisions

Every agent reply keeps a record (`trace`): what it understood, the intent, the actions taken (with details), the **tools called, in order**, the confidence, the reason, who answered, the time and the tokens. In the chat, the actions show up above the reply and the **"why?"** link opens the full record. In the console, the **Decisions** button opens the record of every reply in the conversation at once. Failures, provider switches and extra attempts at the legacy system show up there too.

## Fallback and basic mode

`LLM_PROVIDER` and `LLM_FALLBACK_PROVIDER` in `.env` set the order (default: Gemini → Groq; `custom` is [your own AI](#using-your-own-ai)). If a provider fails (quota, outage, invalid key, timeout, malformed response), the next one takes over and the switch shows up under "why?". With no key at all, or with both down, **basic mode** answers: rules that look up tickets, show deadlines, search the help center, add information to tickets and transfer to an analyst. For a problem that no article is about, it offers an analyst. It does not open tickets (without AI, they cannot be classified safely).

Failover only works if the failure is detected. That is why **a reply without a recorded decision never reaches the employee**: if the model writes text instead of calling `reply` and the decision cannot be read from that text, the turn is discarded (including any draft it built). A format error (that reply without a decision, or a call to a tool that does not exist, which Groq refuses with a 400) gets **one new attempt at the same provider**, because it is usually down to chance; if it happens again, the next in line answers. Quota, outage and timeout go straight to the next one. All the attempts together have one minute; then basic mode answers. Some models (gpt-oss on Groq, for example) sometimes write the decision as JSON or as "key: value" in the text; the code reads both formats and validates them with the same schema as the tool.

## Using your own AI

Any API in the OpenAI format works, with no code changes: a company gateway, OpenRouter, vLLM, Ollama and others. In `.env`:

```bash
LLM_PROVIDER=custom
LLM_FALLBACK_PROVIDER=none
LLM_CUSTOM_BASE_URL=https://ai.example.com/v1   # base address, without /chat/completions
LLM_CUSTOM_MODEL=model-name
LLM_CUSTOM_API_KEY=your-key                     # leave it empty if the server has no key
```

Restart the app: the log shows `[agent] who replies, in order: Custom AI (model-name) → …`. The model must support tool calling. Run `npm run evals -- custom` to see how it does before showing it to anyone. If the server refuses `tool_choice: "required"`, set `LLM_CUSTOM_TOOL_CHOICE=auto`.

The conversations go to the provider you choose, with names and descriptions of problems. Free plans may use that content to improve their products, so check the terms before using real data.

## Choice of model

- **Gemini Flash-Lite (Google) as the main one:** Google's models integrate well with other services and have a free plan, enough to try the project. It is also good at tool calling and the faster of the two: 6.3 s per reply on average in the [evals](evals.md#results).
- **Groq (`openai/gpt-oss-120b`) as the backup:** also free and from another vendor, so an outage or a used-up quota at Google does not take support down. It is a best-effort fallback, protected by the validation described above, and not recommended as the main AI: it decided wrong in 17 of the 45 test conversations kept apart (37.8%), 9 of them without a reply, and took 12.8 s per reply on average ([results](evals.md#results)). With only a Groq key in `.env`, Groq answers everything, so add a Gemini key or your own AI. `npm run setup` offers it only as the backup of Gemini.
- Both can be swapped in `.env` without touching the code (`npm run agent:models` shows what your key can see).

## Cost per conversation

- **Shortcuts without AI** for what is unambiguous: asking for an analyst, confirming/cancelling a draft, choosing a ticket from the list and adding information in the "INC-123: text" format, which prepares a draft to confirm. Thanks and goodbyes do not confirm a draft, and a question after the number ("INC-123: any news?") goes to the AI.
- **Short context:** lean instructions (the rules are in the code), the last 14 messages and compact tool responses.
- **Limits:** up to 8 steps per reply, low temperature, a token cap and a maximum time per reply.
- **Tokens recorded** on every reply (under "why?" and in the evals), to keep track of the cost.

## Usage limits

So that a published version does not use up the free AI quota, there are two limits, both in `.env` (0 turns them off):

- **`CHAT_RATE_LIMIT_PER_MINUTE` (default 10):** messages per minute per employee **to the assistant**. It works as a token bucket: 10 in a row fit and one token comes back every 6 s, so whoever goes over waits a few seconds at most ("Wait 6 seconds", HTTP 429 with `Retry-After`), not a minute. In the conversation with an analyst (or while waiting for one), which spends no AI, **there is no per-minute limit**: the employee writes at their own pace.
- **`AI_DAILY_CALL_LIMIT` (default 300):** AI replies per day in the whole app, counted in the database (they survive restarts; the day changes in São Paulo time). When it runs out, **the chat does not block**: it switches to basic mode and "why?" shows that the quota was reached. Rule-based shortcuts do not use the quota.
