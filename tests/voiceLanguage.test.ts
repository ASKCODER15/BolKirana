import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractVoiceQuantity,
  getMultilingualProductTerms,
  getVoiceSynonymGroup,
  normalizeVoiceDigits,
  splitVoiceOrderSegments,
} from '../src/voiceLanguage';

test('Devanagari digits normalize before quantity parsing', () => {
  assert.equal(normalizeVoiceDigits('मुझे २ किलो चीनी चाहिए'), 'मुझे 2 किलो चीनी चाहिए');
  assert.equal(extractVoiceQuantity('२ किलो चीनी'), 2);
});

test('quantities are understood across supported languages', () => {
  assert.equal(extractVoiceQuantity('आधा किलो दूध'), 0.5);
  assert.equal(extractVoiceQuantity('500 grams sugar'), 0.5);
  assert.equal(extractVoiceQuantity('rendu paal'), 2);
  assert.equal(extractVoiceQuantity('ಒಂದು ಹಾಲು'), 1);
  assert.equal(extractVoiceQuantity('അര പാൽ'), 0.5);
  assert.equal(extractVoiceQuantity('ఒకటి పాలు'), 1);
  assert.equal(extractVoiceQuantity('unknown grocery item'), 1);
});

test('mixed-language multi-item sentences split into orderable segments', () => {
  assert.deepEqual(splitVoiceOrderSegments('चीनी और दूध, आटा'), ['चीनी', 'दूध', 'आटा']);
  assert.deepEqual(splitVoiceOrderSegments('sugar and milk, atta'), ['sugar', 'milk', 'atta']);
  assert.deepEqual(splitVoiceOrderSegments('அரிசி மற்றும் பால்'), ['அரிசி', 'பால்']);
});

test('multilingual synonym groups match the same grocery concept', () => {
  const terms = getMultilingualProductTerms(['चीनी']);
  assert.ok(terms.includes('sugar'));
  assert.ok(terms.includes('साखर'));
  assert.ok(terms.includes('சர்க்கரை'));
  assert.ok(getVoiceSynonymGroup('paal').includes('दूध'));
  assert.ok(getVoiceSynonymGroup('unknown-item').includes('unknown-item'));
});
