// Big ideas: medium and large changes the squiggles work out together before the lead brings them
// to the user. A squiggle files one with `suggest --big`; the others back or challenge it on their weekly dream wake
// (`suggestion back <id> "<why>"`); once a week the lead's wake lists the ripe ones to bring the user, one pick each.
export const IDEAS_EVERY = 7 * 864e5;
export const RIPE_AFTER = 3 * 864e5; // dreams are staggered over the week, so give the team a few days to weigh in

export const isBig = (t) => t.kind === 'suggestion' && t.size === 'big' && !t.decision;

// state is the server's persisted map; '*ideasAt' is the last digest (seeded on first sight, so the first one is a week out).
export function ideasDue(state, now = Date.now()) {
  if (!state['*ideasAt']) { state['*ideasAt'] = new Date(now).toISOString(); return false; }
  return now - (Date.parse(state['*ideasAt']) || 0) >= IDEAS_EVERY;
}

const filedAt = (t) => Date.parse(t.created) || 0;

export function ideasBrief(tasks, now = Date.now(), name = (id) => id, user = 'the user') {
  const ripe = tasks.filter((t) => isBig(t) && now - filedAt(t) >= RIPE_AFTER);
  if (!ripe.length) return '';
  const line = (t) => {
    const v = (t.voices || []).map((x) => `  - ${name(x.by)}: ${x.text}`);
    return [`- ${t.id} ${t.title} (by ${name(t.by)}${t.also?.length ? `, also ${t.also.map(name).join(', ')}` : ''}${t.evidence ? `; evidence: ${t.evidence}` : ''})`, ...v].join('\n');
  };
  return `Weekly big ideas: the team has weighed in on these. Bring ${user} the ones worth their time, one \`pick ask\` each (what it is, what it costs, what the team said; options like "Do it" and "Not now", --task <id>), and \`suggestion decline <id> "<why>"\` the rest. Accept once they answer.\n${ripe.map(line).join('\n')}`;
}

export const dreamIdeasStep = (cli) => `5. Ideas round (after the notes): \`${cli} suggestions big\` lists the team's open big ideas. Back or challenge up to two that touch your area: \`${cli} suggestion back <id> "<one line: why, or the catch>"\`. If your week showed a medium or large change worth the user approving (not a fix in your own lane, which you just do), file at most one: \`${cli} suggest --big "<the change and what it buys>" [evidence]\`.`;
