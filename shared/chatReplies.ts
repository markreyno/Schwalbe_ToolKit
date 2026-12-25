const followUps = [
  'Can you read?',
  'Why are you still talking?',
  'I will peck you.',
  'Peck.',
  'You were warned.',
  'Who taught you to type this fast?',
  'I have two wings and zero answers.',
  'Have you tried asking the other bird?',
  'Fine. There is no other bird.',
  'Let’s take it from the top. This time, read slowly.',
];

export function chatReply(turn: number) {
  if (turn === 0) return 'I am not a feature right now, please check back';
  return followUps[(turn - 1) % followUps.length];
}
