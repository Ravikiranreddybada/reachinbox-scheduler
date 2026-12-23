import type { Step } from './models';

export interface Starter {
  name: string;
  category: string;
  summary: string;
  steps: Step[];
}
const p = (...lines: string[]) => lines.map((line) => `<p>${line}</p>`).join('');
const step = (waitDays: number, subject: string, body: string): Step => ({
  waitDays,
  variants: [{ subject, body, enabled: true }],
});
const HI = 'Hi {{firstName|there}},';

/** Starting texts. Words in [brackets] must be replaced by the user. */
export const STARTERS: Starter[] = [
  {
    name: 'Plain introduction',
    category: 'Introduction',
    summary: 'Say who you are and ask one question',
    steps: [
      step(
        0,
        'Quick question, {{firstName|there}}',
        p(
          HI,
          'I am [your name] from [your company]. We help teams like {{company|yours}} with [one problem].',
          'Is this something you work on this quarter?',
        ),
      ),
    ],
  },
  {
    name: 'Introduction with two follow-ups',
    category: 'Introduction',
    summary: 'A three-step sequence with short reminders',
    steps: [
      step(
        0,
        'Idea for {{company|your team}}',
        p(
          HI,
          'I looked at {{company|your company}} and had one idea about [topic].',
          'Can I send it to you?',
        ),
      ),
      step(3, '', p(HI, 'Did you have time to look at my last email? A short yes or no is fine.')),
      step(
        5,
        '',
        p(HI, 'This is my last email about this. If the timing is wrong, tell me and I will stop.'),
      ),
    ],
  },
  {
    name: 'After a meeting',
    category: 'Follow Up',
    summary: 'Send the notes and the next step',
    steps: [
      step(
        0,
        'Next step after our call',
        p(
          HI,
          'Thank you for your time today.',
          'We agreed on: [point one], [point two].',
          'I will send [item] by [day]. Is that right?',
        ),
      ),
    ],
  },
  {
    name: 'No answer yet',
    category: 'Follow Up',
    summary: 'A polite reminder with one new fact',
    steps: [
      step(
        0,
        'Still useful for {{company|you}}?',
        p(
          HI,
          'I wrote to you about [topic].',
          'One new fact: [fact]. Is it useful for you, or should I close this?',
        ),
      ),
    ],
  },
  {
    name: 'Customer story',
    category: 'Case Study',
    summary: 'Show one real result from one customer',
    steps: [
      step(
        0,
        'How [customer] solved [problem]',
        p(
          HI,
          '[Customer] had the same problem as many teams in your field: [problem].',
          'They changed [action], and the result was [real result].',
          'Do you want the short write-up?',
        ),
      ),
    ],
  },
  {
    name: 'One clear benefit',
    category: 'Value Propositions',
    summary: 'One problem, one benefit, one question',
    steps: [
      step(
        0,
        '[Benefit] for {{company|your team}}',
        p(
          HI,
          'Most {{title|people in your role}} tell us that [problem] takes too much time.',
          'We make that step shorter. Here is how: [one sentence].',
          'Shall I show you on a 15-minute call?',
        ),
      ),
    ],
  },
  {
    name: 'Useful resource',
    category: 'Lead Generation',
    summary: 'Give something useful before you ask',
    steps: [
      step(
        0,
        'A checklist for [topic]',
        p(
          HI,
          'We wrote a one-page checklist about [topic].',
          'It is free, and there is no form. Shall I send it?',
        ),
      ),
    ],
  },
  {
    name: 'Right person?',
    category: 'Lead Generation',
    summary: 'Ask who owns the topic',
    steps: [
      step(
        0,
        'Who works on [topic] at {{company|your company}}?',
        p(
          HI,
          'I want to speak with the person who works on [topic].',
          'Is that you? If not, who should I ask?',
        ),
      ),
    ],
  },
];
export const CATEGORIES = ['All', ...new Set(STARTERS.map((item) => item.category))];
