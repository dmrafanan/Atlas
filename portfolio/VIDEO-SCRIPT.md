# Atlas customer support walkthrough

The video is an edited sequence of actual browser captures, with narration.
The live local session used Gemini 3.5 Flash Lite, MiniLM semantic embeddings,
a separate synthetic operations database, and no historical dataset text.
It is not a continuous real-time screen recording or a latency measurement.

1. **A reviewable next step.** Atlas is a local customer support prototype for the
   fictional Harbor Electronics store. The workspace combines current policy,
   verified order records, and saved conversations.
2. **Ask for missing details.** A customer reports broken headphones and requests
   a return. No order is selected. The Gemini agent asks for an order reference
   rather than inventing a purchase.
3. **Continue the same case.** The customer replies with just ORD-1001. Atlas keeps
   the original issue, verifies the order, retrieves the returns policy, and prepares
   a draft. This live session produced a cited policy answer.
4. **Inspect the evidence and tools.** A numbered citation opens the retrieved
   policy. The activity panel shows order lookup, knowledge search, and draft
   preparation. Quote checks establish membership, not semantic correctness of
   every generated statement.
5. **Confirm separately.** A staff action submits the draft for review. It does
   not approve or issue a refund. Reloading the page restores the same case and
   its pending-review ticket.
6. **Measure the failures.** The portfolio preview preserves all fourteen benchmark
   scenarios. The verification run passed six; eight were incomplete, including
   generation failures and an unavailable policy summary. The offline workflow
   passed thirteen and answered one unsupported question incorrectly.
7. **Explore without a backend.** Visitors can replay attributed recorded scenarios
   and download both full reports. The public preview uses synthetic data, makes
   no model requests, and creates no operational records. The full agent remains
   a local prototype.
