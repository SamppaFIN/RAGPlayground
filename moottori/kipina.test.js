// Aja: node --test moottori/kipina.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearch, createNpc, createEngine } from './kipina.js';

const LAUSEET = [
  'Musti syö aamulla seitsemältä ja illalla kuudelta.',
  'Isoäiti on allerginen pähkinöille.',
  'Talvirenkaat ovat autotallin ylähyllyllä.',
];
const TARINAT = [
  'Goblin: A small thief that hunts in packs.',
  'Giant Spider: It waits on the ceiling and its bite is poisonous.',
  'The blacksmith repairs gear for gold.',
];
const osumat = (tekstit, kysymys) => createSearch(tekstit)(kysymys).map(({ doc }) => doc);

test('haku löytää taivutetun suomen sanan', () => {
  assert.equal(osumat(LAUSEET, 'Missä talvirenkaita säilytetään?')[0], LAUSEET[2]);
  assert.equal(osumat(LAUSEET, 'Mitä isoäidille ei saa tarjota?')[0], LAUSEET[1]);
});

test('lyhyt sana ei osu melkein samaan sanaan', () => {
  assert.deepEqual(osumat(['A scroll called Word of Recall.'], 'Any work for me?'), []);
  assert.equal(osumat(['Takki on eteisessä.', 'Avain on talossa.'], 'Mikä talo?')[0], 'Avain on talossa.');
});

test('haku ei sekoita täytesanoja sisältöön', () => {
  assert.equal(osumat(TARINAT, 'Tell me about goblins')[0], TARINAT[0]);
  assert.deepEqual(osumat(TARINAT, 'What is the weather like?'), []);
  assert.deepEqual(osumat(LAUSEET, 'Mikä on naapurin nimi?'), []);
});

const hahmo = (vastaus) => {
  const kutsut = [];
  const engine = { chat: async (o) => { kutsut.push(o); o.onText(vastaus); return vastaus; } };
  const example = { facts: 'It rains.', line: 'Weather?', reply: 'Wet as a drowned rat, friend.' };
  return { kutsut, npc: createNpc(engine, { persona: 'Innkeeper.', docs: () => TARINAT, example, unknown: ['No idea.', 'Ask the smith.'] }) };
};

test('hahmo saa vain kysymykseen sopivat tiedot', async () => {
  const { kutsut, npc } = hahmo('Small thieves.');
  assert.deepEqual(await npc.say('Tell me about goblins'), { text: 'Small thieves.', facts: [TARINAT[0]] });
  assert.equal(kutsut[0].user, `Facts: ${TARINAT[0]}\nQuestion: Tell me about goblins`);
});

test('jos tietoa ei ole, mallilta ei kysytä', async () => {
  const { kutsut, npc } = hahmo('Invented!');
  assert.equal((await npc.say('What is the weather like?')).text, 'No idea.');
  assert.equal((await npc.say('What is the weather like?')).text, 'Ask the smith.');
  assert.equal(kutsut.length, 0);
});

test('kysymyksen kaiku poistetaan, ja pelkän kaiun tilalle tulee pelin oma tieto', async () => {
  assert.equal((await hahmo('Tell me about goblins They hunt in packs.').npc.say('Tell me about goblins')).text, 'They hunt in packs.');
  assert.equal((await hahmo('Tell me about goblins').npc.say('Tell me about goblins')).text, TARINAT[0]);
});

test('jos malli toistaa esimerkkiä, näytetään pelin oma tieto', async () => {
  assert.equal((await hahmo('Wet as a drowned rat, those goblins.').npc.say('Tell me about goblins')).text, TARINAT[0]);
});

test('"potion" ei ole sama kuin "direction"', () => {
  assert.deepEqual(osumat(['It goes in every direction.'], 'Where can I buy a potion?'), []);
});

test('tuntematon malli kerrotaan heti', () => {
  assert.throws(() => createEngine({ model: 'ei-ole' }), { code: 'model' });
});
