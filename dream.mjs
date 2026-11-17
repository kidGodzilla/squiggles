// Dreaming (anthropic.com/research/components-of-agent-memory): once a week a squiggle's scheduled wake
// becomes a dream wake. No new work: it checks its own notes (charter, journal, task notes) against its own
// transcript, the ground truth, and corrects what's wrong. Wrong notes compound: every later wake loads them.
import { dreamIdeasStep } from './ideas.mjs';

export const DREAM_EVERY = 7 * 864e5;

// First sight staggers squiggles over the week by id, so the team doesn't all dream on the same day.
export function dreamSeed(id, now = Date.now()) {
  let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return now - (h % 7) * 864e5;
}

// r is the squiggle's runtime state; dreamAt is the last dream (or the seed). Returns whether this wake dreams.
export function dreamDue(r, id, now = Date.now()) {
  if (!r.dreamAt) { r.dreamAt = new Date(dreamSeed(id, now)).toISOString(); return false; }
  return now - (Date.parse(r.dreamAt) || 0) >= DREAM_EVERY;
}

export function dreamPrompt({ id, at, cli, runs, maxTurns = 40 }) {
  return `Dream wake (weekly notes check), ${at}. No new work this wake: correct your notes. You have ${maxTurns} turns.

Your notes are your charter, your journal and your task notes (\`${cli} tasks ${id}\`). Every later wake loads them, so a wrong one keeps misleading you. Your transcript is the ground truth: grep it per claim (\`${cli} tail ${id} 3000 | grep -i <word>\`, or ${runs}/${id}.jsonl for older or raw events). Don't read the tail whole: a day of it can run 40k tokens.

1. List the claims in your notes from the last week that later wakes act on: facts, causes, file paths, commands, "X is waiting on Y", "done", numbers.
2. Check each against the transcript, the repo or a quick live read. Mark it right, wrong or stale.
3. Fix only the wrong and stale ones: \`task edit <id> note\` with the corrected text, \`task drop\` for notes that no longer make sense, a charter rewrite (\`charter ${id} "<full text>"\`) if a standing line is wrong. Merge duplicate notes. Never rewrite old journal entries: append one dated "Dream" entry listing each correction (what it said, what's true, the evidence).
4. A recurring mistake across wakes goes in that entry as a lesson, one line.
${dreamIdeasStep(cli)}

End with DONE: <n corrections, the biggest one> or IDLE: notes checked, nothing wrong.`;
}
